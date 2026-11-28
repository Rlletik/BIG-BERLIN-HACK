-- Corrections to case history are recorded as new events.
revoke update, delete on table public.case_events from service_role;
