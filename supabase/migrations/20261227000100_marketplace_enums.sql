-- New enum values. They live in their own migration because Postgres cannot use
-- an enum value in the transaction that adds it.
alter type public.order_status add value if not exists 'requested' before 'awaiting_approval';
alter type public.subscription_status add value if not exists 'requested' before 'pending_mandate';
alter type public.completion_method add value if not exists 'partner_confirmed';
