-- Disconnecting an account deleted the accounts row, but publications.account_id
-- was ON DELETE RESTRICT, so any account that had ever posted could not be
-- disconnected (HTTP 500). Keep the publication history and null the link.
alter table public.publications
  drop constraint if exists publications_account_id_fkey;
alter table public.publications
  add constraint publications_account_id_fkey
  foreign key (account_id) references public.accounts(id) on delete set null;
