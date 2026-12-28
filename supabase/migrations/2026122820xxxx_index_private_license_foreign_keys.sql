-- Cover foreign-key lookups used by the admin panel and license/payment relations.
create index if not exists licenses_app_id_idx on private.licenses(app_id);
create index if not exists licenses_customer_id_idx on private.licenses(customer_id);
create index if not exists payments_license_id_idx on private.payments(license_id);
