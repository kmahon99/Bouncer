begin;
   insert into public.customer_memberships (customer_id, user_id, role, can_publish_policies)
   values ('10000000-0000-4000-8000-000000000001', '11dfaebc-f1de-485f-bb50-edfc15a7eaa6'::uuid, 'admin', true);

   insert into public.workplace_admin_assignments
     (customer_id, workplace_id, user_id, assigned_by, reason)
   values (
     '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001',
     '11dfaebc-f1de-485f-bb50-edfc15a7eaa6'::uuid,
     '9382517e-6f2d-498a-8dab-fa5b4992de5d'::uuid,
     'Local synthetic policy-owner setup'
   );

   insert into public.workplace_policy_owner_assignments
     (customer_id, workplace_id, user_id, assigned_by, reason)
   values (
     '10000000-0000-4000-8000-000000000001',
     '20000000-0000-4000-8000-000000000001',
     '11dfaebc-f1de-485f-bb50-edfc15a7eaa6'::uuid,
     '9382517e-6f2d-498a-8dab-fa5b4992de5d'::uuid,
     'Local synthetic policy-owner setup'
   );
   commit;