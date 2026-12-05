-- Baseline: the chat database as it exists in production ("Chat-Practice") on 2026-12-05.
-- Captured with read-only catalog queries. Schema only: no data and no private.app_settings rows.
-- It replaces the five earlier migrations (now in _archive/), which it already contains.
-- Apply to an EMPTY Supabase project to build a copy (e.g. staging). See supabase/README.md.

-- Extensions (Supabase creates these in the "extensions" schema; most are present by default)
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;

create schema if not exists private;

-- Tables
create table public.messages (
  id uuid default gen_random_uuid() not null,
  group_id text not null,
  sender_id text not null,
  sender_name text not null,
  content text not null,
  created_at timestamp with time zone default now(),
  reactions jsonb default '{}'::jsonb,
  deleted_at timestamp with time zone,
  edited_at timestamp with time zone,
  reply_to_id uuid,
  reply_to_content text,
  reply_to_sender text,
  image_url text,
  image_width integer,
  image_height integer,
  client_id text,
  kind text default 'user'::text not null,
  pinned_at timestamp with time zone,
  pinned_by text,
  mentions text[] default '{}'::text[] not null
);
alter table public.messages add constraint messages_pkey primary key (id);
alter table public.messages add constraint messages_kind_check check ((kind = any (array['user'::text, 'system'::text])));
alter table public.messages add constraint messages_reply_to_id_fkey foreign key (reply_to_id) references public.messages(id);

create table public.group_members (
  group_id text not null,
  clerk_id text not null
);
alter table public.group_members add constraint group_members_pkey primary key (group_id, clerk_id);

create table public.chat_timeouts (
  group_id text not null,
  clerk_id text not null,
  until timestamp with time zone,
  created_at timestamp with time zone default now() not null
);
alter table public.chat_timeouts add constraint chat_timeouts_pkey primary key (group_id, clerk_id);

create table private.app_settings (
  key text not null,
  value text not null
);
alter table private.app_settings add constraint app_settings_pkey primary key (key);

-- Indexes
create index chat_timeouts_clerk_idx on public.chat_timeouts using btree (clerk_id);
create index group_members_clerk_idx on public.group_members using btree (clerk_id);
create index messages_content_trgm_idx on public.messages using gin (content extensions.gin_trgm_ops);
create index messages_created_at_idx on public.messages using btree (created_at);
create index messages_group_created_idx on public.messages using btree (group_id, created_at desc, id desc);
create index messages_group_id_idx on public.messages using btree (group_id);
create index messages_media_idx on public.messages using btree (group_id, created_at desc) where ((image_url is not null) and (deleted_at is null));
create index messages_pinned_idx on public.messages using btree (group_id, pinned_at desc) where (pinned_at is not null);
create index messages_reply_to_id_idx on public.messages using btree (reply_to_id) where (reply_to_id is not null);
create unique index messages_sender_client_id_key on public.messages using btree (sender_id, client_id);

-- Row level security
alter table public.messages enable row level security;
alter table public.group_members enable row level security;
alter table public.chat_timeouts enable row level security;
alter table private.app_settings enable row level security;

-- Functions
create or replace function public.is_group_member(p_group_id text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1 from public.group_members
    where group_id = p_group_id
      and clerk_id = (select auth.jwt() ->> 'sub')
  );
$function$;

create or replace function public.is_chat_timed_out(p_group_id text)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select exists (
    select 1 from public.chat_timeouts
    where group_id = p_group_id
      and clerk_id = (select auth.jwt() ->> 'sub')
      and (until is null or until > now())
  );
$function$;

create or replace function public.chat_message_counts(p_group_id text)
 returns table(sender_id text, messages bigint)
 language sql
 stable
 set search_path to 'public'
as $function$
  select m.sender_id, count(*) from public.messages m
  where m.group_id = p_group_id and m.kind = 'user' and m.deleted_at is null
  group by m.sender_id
$function$;

create or replace function public.send_message(p_client_id text, p_group_id text, p_sender_name text, p_content text, p_reply_to_id uuid default null::uuid, p_reply_to_content text default null::text, p_reply_to_sender text default null::text, p_image_url text default null::text, p_image_width integer default null::integer, p_image_height integer default null::integer, p_mentions text[] default '{}'::text[])
 returns messages
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_sender text := (select auth.jwt() ->> 'sub');
  r public.messages;
begin
  if v_sender is null then
    raise exception 'not authenticated';
  end if;

  -- A retry of a message that already landed before the timeout still returns it.
  select * into r from public.messages
  where sender_id = v_sender and client_id = p_client_id;
  if r.id is not null then
    return r;
  end if;

  if public.is_chat_timed_out(p_group_id) then
    raise exception 'timed out';
  end if;

  insert into public.messages (
    client_id, group_id, sender_id, sender_name, content,
    reply_to_id, reply_to_content, reply_to_sender,
    image_url, image_width, image_height, mentions
  ) values (
    p_client_id, p_group_id, v_sender, p_sender_name, coalesce(p_content, ''),
    p_reply_to_id, p_reply_to_content, p_reply_to_sender,
    p_image_url, p_image_width, p_image_height,
    coalesce(p_mentions[1:20], '{}')
  )
  on conflict (sender_id, client_id) do nothing
  returning * into r;

  if r.id is null then
    select * into r from public.messages
    where sender_id = v_sender and client_id = p_client_id;
  end if;

  return r;
end;
$function$;

create or replace function public.set_message_pinned(p_message_id uuid, p_pinned boolean)
 returns messages
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_user text := (select auth.jwt() ->> 'sub');
  r public.messages;
begin
  if v_user is null then raise exception 'not authenticated'; end if;
  select * into r from public.messages where id = p_message_id for update;
  if r.id is null then raise exception 'message not found'; end if;
  if not public.is_group_member(r.group_id) then raise exception 'not a member of this group'; end if;
  if public.is_chat_timed_out(r.group_id) then raise exception 'timed out'; end if;
  update public.messages
     set pinned_at = case when p_pinned then now() else null end,
         pinned_by = case when p_pinned then v_user else null end
   where id = p_message_id
   returning * into r;
  return r;
end;
$function$;

create or replace function public.toggle_reaction(p_message_id uuid, p_emoji text)
 returns messages
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_user text := (select auth.jwt() ->> 'sub');
  r public.messages;
  k text;
  arr jsonb;
  kept jsonb;
  had_same boolean := false;
  next_r jsonb := '{}'::jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;
  if p_emoji is null or length(p_emoji) = 0 or length(p_emoji) > 16 then
    raise exception 'invalid emoji';
  end if;

  select * into r from public.messages where id = p_message_id for update;
  if r.id is null then
    raise exception 'message not found';
  end if;
  if public.is_chat_timed_out(r.group_id) then
    raise exception 'timed out';
  end if;

  for k, arr in select key, value from jsonb_each(coalesce(r.reactions, '{}'::jsonb)) loop
    if k = p_emoji and arr @> to_jsonb(v_user) then
      had_same := true;
    end if;
    select coalesce(jsonb_agg(u), '[]'::jsonb) into kept
      from jsonb_array_elements(arr) u where u <> to_jsonb(v_user);
    if jsonb_array_length(kept) > 0 then
      next_r := next_r || jsonb_build_object(k, kept);
    end if;
  end loop;

  if not had_same then
    next_r := jsonb_set(next_r, array[p_emoji],
                coalesce(next_r -> p_emoji, '[]'::jsonb) || to_jsonb(v_user), true);
  end if;

  update public.messages set reactions = next_r where id = p_message_id returning * into r;
  return r;
end;
$function$;

create or replace function public.unread_counts(p_reads jsonb)
 returns table(group_id text, unread integer, mentioned integer)
 language sql
 stable
 set search_path to 'public'
as $function$
  with me as (select (select auth.jwt() ->> 'sub') as id)
  select r.key as group_id,
         count(m.id)::int as unread,
         (count(m.id) filter (where (select id from me) = any (m.mentions)))::int as mentioned
  from jsonb_each_text(coalesce(p_reads, '{}'::jsonb)) r
  left join lateral (
    select id, mentions
    from public.messages
    where messages.group_id = r.key
      and messages.created_at > coalesce(nullif(r.value, '')::timestamptz, 'epoch'::timestamptz)
      and messages.sender_id <> (select id from me)
      and messages.kind = 'user'
      and messages.deleted_at is null
    order by messages.created_at desc
    limit 100
  ) m on true
  group by r.key
$function$;

create or replace function private.notify_new_message()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_url text;
  v_secret text;
begin
  if new.kind <> 'user' then
    return new;
  end if;
  select value into v_url from private.app_settings where key = 'chat_webhook_url';
  select value into v_secret from private.app_settings where key = 'chat_webhook_secret';
  if v_url is null or v_secret is null then
    return new;
  end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('type', 'INSERT', 'record', to_jsonb(new)),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', v_secret),
    timeout_milliseconds := 8000
  );
  return new;
exception when others then
  -- a push problem must never block the message itself
  return new;
end;
$function$;

-- Trigger
create trigger messages_notify_after_insert after insert on public.messages for each row execute function private.notify_new_message();

-- Policies
create policy "allow insert" on public.messages as permissive for insert to public
  with check (((( select auth.jwt() as jwt) ->> 'sub'::text) = sender_id));
create policy "allow read" on public.messages as permissive for select to public
  using (true);
create policy "allow update" on public.messages as permissive for update to public
  using (true)
  with check (true);
create policy "read own memberships" on public.group_members as permissive for select to authenticated
  using ((clerk_id = ( select (auth.jwt() ->> 'sub'::text))));
create policy "read own timeouts" on public.chat_timeouts as permissive for select to authenticated
  using ((clerk_id = ( select (auth.jwt() ->> 'sub'::text))));

-- Grants (match production; Supabase grants everything on new public tables by default)
revoke all on public.chat_timeouts from anon, authenticated;
grant select, references, trigger, truncate on public.chat_timeouts to anon, authenticated;
revoke execute on function public.chat_message_counts(text) from public, anon, authenticated;
revoke execute on function public.is_group_member(text) from public;
revoke execute on function public.is_chat_timed_out(text) from public;
revoke execute on function public.set_message_pinned(uuid, boolean) from public;
grant execute on function public.is_group_member(text) to anon, authenticated, service_role;
grant execute on function public.is_chat_timed_out(text) to anon, authenticated, service_role;
grant execute on function public.set_message_pinned(uuid, boolean) to anon, authenticated, service_role;
grant execute on function public.chat_message_counts(text) to service_role;

-- Realtime
alter publication supabase_realtime add table public.messages;

-- Storage buckets (public, 10 MB) and their policies
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('chat-images', 'chat-images', true, 10485760, array['image/jpeg','image/png','image/webp','image/heic','image/gif']),
  ('group-images', 'group-images', true, 10485760, array['image/jpeg','image/png','image/webp','image/heic']),
  ('profile-pictures', 'profile-pictures', true, 10485760, array['image/jpeg','image/png','image/webp','image/heic'])
on conflict (id) do nothing;

create policy "Allow all operations 13c5jeu_0" on storage.objects as permissive for select to public
  using ((bucket_id = 'group-images'::text));
create policy "Allow all operations 13c5jeu_1" on storage.objects as permissive for insert to public
  with check ((bucket_id = 'group-images'::text));
create policy "Allow all operations 13c5jeu_2" on storage.objects as permissive for update to public
  using ((bucket_id = 'group-images'::text));
create policy "Allow all operations 13c5jeu_3" on storage.objects as permissive for delete to public
  using ((bucket_id = 'group-images'::text));
create policy "Allow all operations 1skn4k9_0" on storage.objects as permissive for insert to public
  with check ((bucket_id = 'profile-pictures'::text));
create policy "Allow all operations 1skn4k9_1" on storage.objects as permissive for select to public
  using ((bucket_id = 'profile-pictures'::text));
create policy "Allow all operations 1skn4k9_2" on storage.objects as permissive for update to public
  using ((bucket_id = 'profile-pictures'::text));
create policy "Allow all operations 1skn4k9_3" on storage.objects as permissive for delete to public
  using ((bucket_id = 'profile-pictures'::text));
create policy "Allow all operations chat_images_delete" on storage.objects as permissive for delete to public
  using ((bucket_id = 'chat-images'::text));
create policy "Allow all operations chat_images_insert" on storage.objects as permissive for insert to public
  with check ((bucket_id = 'chat-images'::text));
create policy "Allow all operations chat_images_select" on storage.objects as permissive for select to public
  using ((bucket_id = 'chat-images'::text));
create policy "Allow all operations chat_images_update" on storage.objects as permissive for update to public
  using ((bucket_id = 'chat-images'::text))
  with check ((bucket_id = 'chat-images'::text));
