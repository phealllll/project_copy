import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional
from uuid import UUID, uuid4

import psycopg
import stripe
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from psycopg.rows import dict_row
from pydantic import BaseModel

from app.api.auth import CurrentUser, get_current_user
from app.api.events import require_host
from app.api.tickets import generate_qr_token

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""
stripe.api_key = os.environ.get("STRIPE_SECRET_KEY", "sk_test_placeholder")
STRIPE_WEBHOOK_SECRET = (os.environ.get("STRIPE_WEBHOOK_SECRET") or "").strip()
FRONTEND_URL = (os.environ.get("FRONTEND_URL") or "http://localhost:5173").strip().rstrip("/")

PLATFORM_FEE_BPS = 1000  # 10.00% platform fee
CHECKOUT_EXPIRES_SECONDS = 31 * 60  # Stripe minimum is 30 min; +1 min buffer prevents clock skew

router = APIRouter(prefix="/payments", tags=["Payments & Stripe Connect"])


class PaidTicketCheckoutRequest(BaseModel):
    event_id: UUID
    promo_media_consent: bool = False


class PinBoostCheckoutRequest(BaseModel):
    event_id: UUID
    tier: Literal["24h", "72h"] = "24h"


def _require_stripe_configured():
    if not stripe.api_key or stripe.api_key == "sk_test_placeholder":
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Set STRIPE_SECRET_KEY (sk_test_...) in .env to run Stripe endpoints.",
        )


def _is_ended(ends_at: Optional[datetime]) -> bool:
    if ends_at is None:
        return False
    dt = ends_at.replace(tzinfo=timezone.utc) if ends_at.tzinfo is None else ends_at.astimezone(timezone.utc)
    return dt <= datetime.now(timezone.utc)


def _is_connect_account_ready(acct) -> bool:
    if not acct:
        return False
    charges_enabled = bool(acct.get("charges_enabled"))
    caps = acct.get("capabilities") or {}
    transfers = caps.get("transfers")
    transfers_ok = transfers == "active" if transfers is not None else True
    return charges_enabled and transfers_ok


def _issue_auto_refund(
    payment_intent_id: Optional[str],
    reason_note: str,
    stripe_event_id: str,
    is_connect_charge: bool = True,
) -> Optional[str]:
    if not payment_intent_id:
        print(f"[payments.webhook] Auto-refund skipped (missing payment_intent): {reason_note}")
        return None

    refund_kwargs = {
        "payment_intent": payment_intent_id,
        "idempotency_key": f"auto-refund-{stripe_event_id}",
        "metadata": {
            "auto_refund_reason": reason_note,
            "stripe_event_id": stripe_event_id,
        },
    }
    if is_connect_charge:
        refund_kwargs["reverse_transfer"] = True
        refund_kwargs["refund_application_fee"] = True

    try:
        refund = stripe.Refund.create(**refund_kwargs)
    except Exception as exc:
        err_code = getattr(exc, "code", None)
        err_msg = str(exc).lower()
        if err_code == "charge_already_refunded" or "already been refunded" in err_msg:
            print(f"[payments.webhook] PaymentIntent {payment_intent_id} was already refunded ({reason_note}).")
            return "already_refunded"
        if is_connect_charge and ("transfer" in err_msg or "application fee" in err_msg or "application_fee" in err_msg):
            try:
                refund = stripe.Refund.create(
                    payment_intent=payment_intent_id,
                    idempotency_key=f"auto-refund-direct-{stripe_event_id}",
                    metadata={
                        "auto_refund_reason": reason_note,
                        "stripe_event_id": stripe_event_id,
                    },
                )
            except Exception as fb_exc:
                if getattr(fb_exc, "code", None) == "charge_already_refunded":
                    return "already_refunded"
                print(f"[payments.webhook] CRITICAL: Direct fallback refund failed for {payment_intent_id}: {fb_exc}")
                raise HTTPException(
                    status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                    detail="Auto-refund failed; webhook retry required.",
                ) from fb_exc
        else:
            print(f"[payments.webhook] CRITICAL: Auto-refund failed for {payment_intent_id} ({reason_note}): {exc}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Auto-refund failed; webhook retry required.",
            ) from exc

    refund_status = refund.get("status") if isinstance(refund, dict) else getattr(refund, "status", None)
    refund_id = refund.get("id") if isinstance(refund, dict) else getattr(refund, "id", None)
    if refund_status == "failed":
        print(f"[payments.webhook] CRITICAL: Stripe returned failed refund {refund_id} for {payment_intent_id}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Stripe refund reported failed status; webhook retry required.",
        )

    print(f"[payments.webhook] Auto-refunded {payment_intent_id} (refund={refund_id}): {reason_note}")
    return refund_id


def _record_webhook_event(stripe_event_id: str, event_type: str) -> None:
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type)
                VALUES (%s, %s)
                ON CONFLICT (stripe_event_id) DO NOTHING;
                """,
                (stripe_event_id, event_type),
            )
        conn.commit()


# --- Host Stripe Connect Express Onboarding ---
@router.post("/connect/onboard")
def create_connect_onboarding_link(host: CurrentUser = Depends(require_host)):
    _require_stripe_configured()

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT stripe_account_id FROM public.hosts WHERE host_id = %s;",
                (host.user_id,),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=403, detail="Host profile not found.")

            account_id = row["stripe_account_id"]
            if not account_id:
                account = stripe.Account.create(
                    type="express",
                    country="CA",
                    email=host.email,
                    capabilities={"card_payments": {"requested": True}, "transfers": {"requested": True}},
                )
                account_id = account.id
                cur.execute(
                    """
                    UPDATE public.hosts
                    SET stripe_account_id = %s, stripe_onboarding_complete = FALSE
                    WHERE host_id = %s;
                    """,
                    (account_id, host.user_id),
                )
        conn.commit()

    link = stripe.AccountLink.create(
        account=account_id,
        refresh_url=f"{FRONTEND_URL}/host/onboarding?refresh=1",
        return_url=f"{FRONTEND_URL}/host/onboarding?complete=1",
        type="account_onboarding",
    )
    return {"stripe_account_id": account_id, "onboarding_url": link.url}


# --- Create Paid Ticket Stripe Checkout Session ---
@router.post("/checkout/ticket")
def create_ticket_checkout(body: PaidTicketCheckoutRequest, current_user: CurrentUser = Depends(get_current_user)):
    _require_stripe_configured()

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT e.event_id, e.host_id, e.title, e.capacity, e.ticket_price_cents,
                       e.ends_at, e.cancelled_at,
                       h.stripe_account_id, h.stripe_onboarding_complete
                FROM public.events e
                JOIN public.hosts h ON h.host_id = e.host_id
                WHERE e.event_id = %s;
                """,
                (body.event_id,),
            )
            event = cur.fetchone()
            if not event:
                raise HTTPException(status_code=404, detail="Event not found.")
            if event["cancelled_at"] is not None:
                raise HTTPException(status_code=400, detail="This event has been cancelled.")
            if _is_ended(event["ends_at"]):
                raise HTTPException(status_code=400, detail="Event has already ended.")
            if int(event["ticket_price_cents"] or 0) <= 0:
                raise HTTPException(status_code=400, detail="Event is free; use POST /tickets/reserve.")
            if not event["stripe_account_id"]:
                raise HTTPException(status_code=400, detail="Host has not linked a payout account yet.")

            cur.execute(
                """
                SELECT ticket_id FROM public.tickets
                WHERE event_id = %s AND user_id = %s AND status IN ('issued', 'checked_in');
                """,
                (body.event_id, current_user.user_id),
            )
            if cur.fetchone():
                raise HTTPException(status_code=409, detail="You already hold a ticket for this event.")

            cur.execute(
                """
                SELECT COUNT(*) AS sold FROM public.tickets
                WHERE event_id = %s AND status IN ('issued', 'checked_in');
                """,
                (body.event_id,),
            )
            if event["capacity"] is not None and int(cur.fetchone()["sold"] or 0) >= int(event["capacity"]):
                raise HTTPException(status_code=409, detail="Event is sold out.")

    try:
        acct = stripe.Account.retrieve(event["stripe_account_id"])
    except Exception as exc:
        print(f"[payments.checkout] Failed to verify host Stripe account {event['stripe_account_id']}: {exc}")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not verify host payout readiness. Please try again shortly.",
        ) from exc

    is_ready = _is_connect_account_ready(acct)
    if bool(event["stripe_onboarding_complete"]) != is_ready:
        with psycopg.connect(DATABASE_URL) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE public.hosts SET stripe_onboarding_complete = %s WHERE host_id = %s;",
                    (is_ready, event["host_id"]),
                )
            conn.commit()

    if not is_ready:
        raise HTTPException(
            status_code=400,
            detail="Host payout onboarding is incomplete. Paid tickets are unavailable until the host finishes Stripe verification.",
        )

    price_cents = int(event["ticket_price_cents"])
    app_fee_cents = (price_cents * PLATFORM_FEE_BPS) // 10000

    session = stripe.checkout.Session.create(
        mode="payment",
        payment_method_types=["card"],
        expires_at=int(time.time()) + CHECKOUT_EXPIRES_SECONDS,
        line_items=[
            {
                "price_data": {
                    "currency": "cad",
                    "unit_amount": price_cents,
                    "product_data": {"name": f"Pheals Ticket: {event['title']}"},
                },
                "quantity": 1,
            }
        ],
        payment_intent_data={
            "application_fee_amount": app_fee_cents,
            "transfer_data": {"destination": event["stripe_account_id"]},
        },
        metadata={
            "checkout_type": "ticket",
            "event_id": str(body.event_id),
            "user_id": str(current_user.user_id),
            "promo_media_consent": "true" if body.promo_media_consent else "false",
        },
        success_url=f"{FRONTEND_URL}/tickets?success=1",
        cancel_url=f"{FRONTEND_URL}/events/{body.event_id}?canceled=1",
    )
    return {"checkout_url": session.url, "session_id": session.id}


# --- Host Promoted-Pin Gold Boost Checkout ---
@router.post("/checkout/boost")
def create_pin_boost_checkout(body: PinBoostCheckoutRequest, host: CurrentUser = Depends(require_host)):
    _require_stripe_configured()

    boost_prices = {"24h": (1500, 24), "72h": (3500, 72)}  # CAD cents ($15 / $35)
    amount_cents, hours = boost_prices[body.tier]

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT title, ends_at, cancelled_at
                FROM public.events
                WHERE event_id = %s AND host_id = %s;
                """,
                (body.event_id, host.user_id),
            )
            event = cur.fetchone()
            if not event:
                raise HTTPException(status_code=404, detail="Event not found or not owned by you.")
            if event["cancelled_at"] is not None:
                raise HTTPException(status_code=400, detail="Cannot boost a cancelled event.")
            if _is_ended(event["ends_at"]):
                raise HTTPException(status_code=400, detail="Cannot boost an event that has already ended.")

    session = stripe.checkout.Session.create(
        mode="payment",
        payment_method_types=["card"],
        expires_at=int(time.time()) + CHECKOUT_EXPIRES_SECONDS,
        line_items=[
            {
                "price_data": {
                    "currency": "cad",
                    "unit_amount": amount_cents,
                    "product_data": {"name": f"Gold Map Pin Boost ({body.tier}): {event['title']}"},
                },
                "quantity": 1,
            }
        ],
        metadata={
            "checkout_type": "pin_boost",
            "event_id": str(body.event_id),
            "boost_hours": str(hours),
        },
        success_url=f"{FRONTEND_URL}/host/dashboard?boosted=1",
        cancel_url=f"{FRONTEND_URL}/host/dashboard?canceled=1",
    )
    return {"checkout_url": session.url, "session_id": session.id}


def _process_stripe_webhook_sync(payload: bytes, stripe_signature: str) -> dict:
    if not STRIPE_WEBHOOK_SECRET:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Stripe webhook secret is not configured.",
        )

    try:
        event = stripe.Webhook.construct_event(payload, stripe_signature, STRIPE_WEBHOOK_SECRET)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid Stripe webhook signature.")

    stripe_event_id = event["id"]
    event_type = event["type"]
    refund_reason: Optional[str] = None
    refund_payment_intent: Optional[str] = None
    refund_is_connect = True

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT 1 FROM public.stripe_webhook_events WHERE stripe_event_id = %s;",
                (stripe_event_id,),
            )
            if cur.fetchone():
                return {"status": "already_processed"}

            if event_type == "checkout.session.completed":
                session = event["data"]["object"]
                if session.get("payment_status") not in ("paid", "no_payment_required"):
                    return {"status": "ignored_unpaid", "type": event_type}

                meta = session.get("metadata", {})
                checkout_type = meta.get("checkout_type")

                if checkout_type == "ticket":
                    event_id = UUID(meta["event_id"])
                    user_id = UUID(meta["user_id"])
                    consent = meta.get("promo_media_consent") == "true"
                    payment_intent_id = session.get("payment_intent")

                    cur.execute(
                        """
                        SELECT event_id, capacity, ends_at, cancelled_at
                        FROM public.events
                        WHERE event_id = %s
                        FOR UPDATE;
                        """,
                        (event_id,),
                    )
                    ev_row = cur.fetchone()

                    cur.execute(
                        "SELECT 1 FROM public.stripe_webhook_events WHERE stripe_event_id = %s;",
                        (stripe_event_id,),
                    )
                    if cur.fetchone():
                        conn.rollback()
                        return {"status": "already_processed"}

                    if not ev_row:
                        refund_reason = "event_not_found"
                        refund_payment_intent = payment_intent_id
                    elif ev_row["cancelled_at"] is not None:
                        refund_reason = "event_cancelled"
                        refund_payment_intent = payment_intent_id
                    elif _is_ended(ev_row["ends_at"]):
                        refund_reason = "event_already_ended"
                        refund_payment_intent = payment_intent_id
                    else:
                        cur.execute(
                            """
                            SELECT ticket_id, stripe_payment_intent_id
                            FROM public.tickets
                            WHERE event_id = %s AND user_id = %s AND status IN ('issued', 'checked_in');
                            """,
                            (event_id, user_id),
                        )
                        existing_ticket = cur.fetchone()
                        if existing_ticket:
                            if payment_intent_id and existing_ticket["stripe_payment_intent_id"] == payment_intent_id:
                                cur.execute(
                                    """
                                    INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type)
                                    VALUES (%s, %s)
                                    ON CONFLICT (stripe_event_id) DO NOTHING;
                                    """,
                                    (stripe_event_id, event_type),
                                )
                                conn.commit()
                                return {"status": "already_processed"}
                            refund_reason = "duplicate_ticket"
                            refund_payment_intent = payment_intent_id
                        else:
                            cur.execute(
                                """
                                SELECT COUNT(*) AS sold FROM public.tickets
                                WHERE event_id = %s AND status IN ('issued', 'checked_in');
                                """,
                                (event_id,),
                            )
                            sold = int(cur.fetchone()["sold"] or 0)
                            if ev_row["capacity"] is not None and sold >= int(ev_row["capacity"]):
                                refund_reason = "event_sold_out"
                                refund_payment_intent = payment_intent_id
                            else:
                                cur.execute(
                                    """
                                    INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type)
                                    VALUES (%s, %s)
                                    ON CONFLICT (stripe_event_id) DO NOTHING
                                    RETURNING stripe_event_id;
                                    """,
                                    (stripe_event_id, event_type),
                                )
                                if not cur.fetchone():
                                    conn.rollback()
                                    return {"status": "already_processed"}

                                ticket_id = uuid4()
                                qr_token = generate_qr_token(ticket_id, event_id, user_id)
                                cur.execute(
                                    """
                                    INSERT INTO public.tickets (
                                        ticket_id, event_id, user_id, status, promo_media_consent,
                                        stripe_payment_intent_id, qr_signature, qr_hmac_signature
                                    )
                                    VALUES (%s, %s, %s, 'issued', %s, %s, %s, %s);
                                    """,
                                    (
                                        ticket_id,
                                        event_id,
                                        user_id,
                                        consent,
                                        payment_intent_id,
                                        qr_token,
                                        qr_token,
                                    ),
                                )
                                conn.commit()
                                return {"status": "processed", "type": event_type}

                    # Auto-refund required: release the FOR UPDATE lock before calling Stripe
                    conn.rollback()

                elif checkout_type == "pin_boost":
                    event_id = UUID(meta["event_id"])
                    hours = max(1, min(720, int(meta.get("boost_hours", 24))))
                    payment_intent_id = session.get("payment_intent")

                    cur.execute(
                        """
                        SELECT event_id, ends_at, cancelled_at
                        FROM public.events
                        WHERE event_id = %s
                        FOR UPDATE;
                        """,
                        (event_id,),
                    )
                    ev_row = cur.fetchone()

                    cur.execute(
                        "SELECT 1 FROM public.stripe_webhook_events WHERE stripe_event_id = %s;",
                        (stripe_event_id,),
                    )
                    if cur.fetchone():
                        conn.rollback()
                        return {"status": "already_processed"}

                    if not ev_row or ev_row["cancelled_at"] is not None or _is_ended(ev_row["ends_at"]):
                        refund_reason = "boost_event_cancelled_or_ended"
                        refund_payment_intent = payment_intent_id
                        refund_is_connect = False
                        conn.rollback()
                    else:
                        cur.execute(
                            """
                            INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type)
                            VALUES (%s, %s)
                            ON CONFLICT (stripe_event_id) DO NOTHING
                            RETURNING stripe_event_id;
                            """,
                            (stripe_event_id, event_type),
                        )
                        if not cur.fetchone():
                            conn.rollback()
                            return {"status": "already_processed"}

                        cur.execute(
                            """
                            SELECT column_name
                            FROM information_schema.columns
                            WHERE table_schema = 'public'
                              AND table_name = 'events'
                              AND column_name IN ('is_promoted_pin', 'is_promoted', 'promoted_until');
                            """
                        )
                        cols = {r["column_name"] for r in cur.fetchall()}

                        set_clauses = []
                        params = []
                        if "is_promoted_pin" in cols:
                            set_clauses.append("is_promoted_pin = TRUE")
                        if "is_promoted" in cols:
                            set_clauses.append("is_promoted = TRUE")
                        if "promoted_until" in cols:
                            set_clauses.append(
                                "promoted_until = GREATEST(COALESCE(promoted_until, NOW()), NOW()) + (%s * INTERVAL '1 hour')"
                            )
                            params.append(hours)

                        if set_clauses:
                            params.append(event_id)
                            cur.execute(
                                f"UPDATE public.events SET {', '.join(set_clauses)} WHERE event_id = %s;",
                                params,
                            )
                        conn.commit()
                        return {"status": "processed", "type": event_type}

                else:
                    cur.execute(
                        """
                        INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type)
                        VALUES (%s, %s)
                        ON CONFLICT (stripe_event_id) DO NOTHING;
                        """,
                        (stripe_event_id, event_type),
                    )
                    conn.commit()
                    return {"status": "processed", "type": event_type}

            elif event_type == "account.updated":
                cur.execute(
                    """
                    INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type)
                    VALUES (%s, %s)
                    ON CONFLICT (stripe_event_id) DO NOTHING
                    RETURNING stripe_event_id;
                    """,
                    (stripe_event_id, event_type),
                )
                if not cur.fetchone():
                    conn.rollback()
                    return {"status": "already_processed"}

                acct = event["data"]["object"]
                is_ready = _is_connect_account_ready(acct)
                cur.execute(
                    "UPDATE public.hosts SET stripe_onboarding_complete = %s WHERE stripe_account_id = %s;",
                    (is_ready, acct["id"]),
                )
                conn.commit()
                return {"status": "processed", "type": event_type}

            elif event_type == "charge.refunded":
                cur.execute(
                    """
                    INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type)
                    VALUES (%s, %s)
                    ON CONFLICT (stripe_event_id) DO NOTHING
                    RETURNING stripe_event_id;
                    """,
                    (stripe_event_id, event_type),
                )
                if not cur.fetchone():
                    conn.rollback()
                    return {"status": "already_processed"}

                charge = event["data"]["object"]
                payment_intent_id = charge.get("payment_intent")
                amount = int(charge.get("amount") or 0)
                amount_refunded = int(charge.get("amount_refunded") or 0)
                is_fully_refunded = bool(charge.get("refunded")) or (amount > 0 and amount_refunded >= amount)

                if payment_intent_id and is_fully_refunded:
                    cur.execute(
                        """
                        UPDATE public.tickets
                        SET status = 'refunded'
                        WHERE stripe_payment_intent_id = %s
                          AND status IN ('issued', 'checked_in');
                        """,
                        (payment_intent_id,),
                    )
                conn.commit()
                return {"status": "processed", "type": event_type}

            else:
                cur.execute(
                    """
                    INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type)
                    VALUES (%s, %s)
                    ON CONFLICT (stripe_event_id) DO NOTHING;
                    """,
                    (stripe_event_id, event_type),
                )
                conn.commit()
                return {"status": "processed", "type": event_type}

    if refund_reason:
        refund_id = _issue_auto_refund(
            refund_payment_intent,
            refund_reason,
            stripe_event_id,
            is_connect_charge=refund_is_connect,
        )
        _record_webhook_event(stripe_event_id, event_type)
        return {
            "status": "refunded" if refund_id else "refund_skipped_missing_payment_intent",
            "reason": refund_reason,
            "refund_id": refund_id,
            "type": event_type,
        }

    return {"status": "processed", "type": event_type}


# --- Idempotent Stripe Webhook Handler ---
@router.post("/webhook")
async def stripe_webhook(request: Request, stripe_signature: str = Header(default="", alias="Stripe-Signature")):
    payload = await request.body()
    return await run_in_threadpool(_process_stripe_webhook_sync, payload, stripe_signature)