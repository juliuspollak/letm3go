begin;

-- Keep the location audiences and coordinate visibility windows. A workout has
-- its own freshness window even when its publisher has never obtained a fix.
create or replace function public.my_friend_locations()
returns table(user_id uuid,display_name text,latitude double precision,longitude double precision,updated_at timestamptz,place_name text,place_since timestamptz,activity text,workout_age double precision)
language sql security definer set search_path=public,pg_temp as $$
 select p.user_id,f.display_name::text,case when v.visible then p.latitude end,case when v.visible then p.longitude end,
  case when p.latitude is not null and p.longitude is not null then p.updated_at end,case when v.visible then p.place_name end,case when v.visible then p.place_since end,
  case when p.workout_status_at is null and p.workout_at=p.updated_at and p.workout_at>now()-interval '2 minutes' then 'workout'::text end,
  case when v.workout
   then extract(epoch from now()-p.workout_status_at)::double precision end
 from public.my_friends() f join public.friend_presence_shares p on p.user_id=f.user_id
 cross join lateral (select p.latitude is not null and p.longitude is not null and p.updated_at>now()-interval '24 hours' as visible,
  p.workout_running and p.workout_status_at>now()-interval '2 minutes' as workout) v
 where auth.uid() is not null and p.enabled and (v.visible or v.workout)
 order by p.updated_at desc nulls last
$$;

revoke all on function public.my_friend_locations() from public,anon,authenticated;
grant execute on function public.my_friend_locations() to authenticated;

create or replace function public.my_household_location_status()
returns table(user_id uuid,display_name text,sharing_enabled boolean,
 latitude double precision,longitude double precision,accuracy_m double precision,
 speed_kmh double precision,location_at timestamptz,server_now timestamptz,arrived_at timestamptz,activity text,workout_age double precision)
language sql stable security definer set search_path='' as $$
 select member.user_id,
  public.person_display_name(member.user_id),
  coalesce(l.enabled,false),
  case when v.visible then l.latitude end,
  case when v.visible then l.longitude end,
  case when v.visible then l.accuracy_m end,
  case when v.visible then l.speed_kmh end,
  case when coalesce(l.enabled,false) and l.location_at>=greatest(me.joined_at,member.joined_at) then l.location_at end,
  now(),
  case when v.visible and public.live_location_arrival(l)>=greatest(me.joined_at,member.joined_at)
   then public.live_location_arrival(l) end,
  case when v.visible and (l.workout_status_at is null or l.activity is distinct from 'workout') then l.activity end,
  case when l.enabled and l.workout_running and l.workout_status_at>=greatest(me.joined_at,member.joined_at)
   and l.workout_status_at>now()-interval '2 minutes' then extract(epoch from now()-l.workout_status_at)::double precision end
 from public.household_memberships me
 join public.household_memberships member on member.household_id=me.household_id and member.user_id<>me.user_id
 left join public.household_live_locations l on l.user_id=member.user_id
 cross join lateral (select coalesce(l.enabled,false) and l.latitude is not null and l.longitude is not null
  and l.location_at>now()-interval '24 hours'
  and l.location_at>=greatest(me.joined_at,member.joined_at) as visible) v
 where me.user_id=auth.uid()
 order by 2
$$;
revoke all on function public.my_household_location_status() from public,anon,authenticated;
grant execute on function public.my_household_location_status() to authenticated;

-- Filter journal dates before ordering and limiting the cloud page. The
-- original signature remains the overlap query for older clients and maps.
create or replace function public.journey_metadata_date_page(p_owner uuid,p_refs text[],p_journal_dates boolean,p_detail_refs text[] default '{}',p_since_revision integer default null,p_cursor text default null,p_at_revision integer default null,p_limit integer default 500,p_place_refs text[] default '{}',p_list boolean default false,p_from timestamptz default null,p_to timestamptz default null,p_before timestamptz default null,p_before_id uuid default null,p_query text default '',p_activity text default null,p_sort text default 'newest',p_before_metric numeric default null,p_geometry boolean default false,p_equipment text default null,p_favourite_refs text[] default null,p_archived_refs text[] default '{}',p_show_archived boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare state public.journey_metadata_state; result jsonb; refs text[]; expanded text[]; previous integer:=0;
 changes jsonb; next_cursor text; changes_more boolean; head integer; detail_places text[]; page_refs text[]; next_activity jsonb; page jsonb;

begin
 if p_owner is distinct from auth.uid() or not public.account_is_active() then raise exception 'Authenticated journey metadata owner mismatch'; end if;

 if cardinality(p_place_refs)>200 or cardinality(p_refs)>200 or cardinality(p_detail_refs)>50 or p_limit is null or p_limit not between 1 and 500 then raise exception 'Journey scope is too large'; end if;
 select * into state from public.journey_metadata_state where owner_id=p_owner;
 head:=coalesce(least(p_at_revision,state.revision),state.revision);
 refs:=coalesce(p_refs,'{}');
 if p_list then
  if p_sort not in ('newest','distance','duration') or length(p_query)>200 then raise exception 'Invalid activity page';end if;
  select coalesce(jsonb_agg(row order by metric desc,started_at desc,id desc),'[]') into page from (
   select jsonb_build_object('id',a.id,'at',a.started_at,'metric',case p_sort when 'distance' then case when jsonb_typeof(d.snapshot->'summary'->'estimatedMeters')='number' then (d.snapshot->'summary'->>'estimatedMeters')::numeric else a.distance_meters end when 'duration' then a.duration_seconds else 0 end) row,
    a.id,a.started_at,case p_sort when 'distance' then case when jsonb_typeof(d.snapshot->'summary'->'estimatedMeters')='number' then (d.snapshot->'summary'->>'estimatedMeters')::numeric else a.distance_meters end when 'duration' then a.duration_seconds else 0 end metric
   from public.activities a left join public.journey_activity_metadata m on m.owner_id=a.owner_id and m.ref=a.id::text
   left join public.journey_distance_summary d on d.owner_id=a.owner_id and d.ref=a.id::text
   where a.owner_id=p_owner
    and (p_favourite_refs is null or a.id::text=any(p_favourite_refs))
    and (p_show_archived or not a.id::text=any(p_archived_refs))
    and (not p_show_archived or a.id::text=any(p_archived_refs))
    and (p_equipment is null or exists(select 1 from jsonb_array_elements(a.equipment) e where e->>'id'=p_equipment)
     or a.vehicle=(select name from public.collection_items where owner_id=p_owner and id::text=p_equipment))
    and (
     ((p_from is null or case
       when p_journal_dates and a.recording_mode in ('manual','historical','watch') then a.started_at>=p_from
       when p_journal_dates and p_to is not null then a.ended_at>p_from or a.started_at=p_from
       else a.ended_at>=p_from end) and (p_to is null or a.started_at<p_to))
     or (not p_journal_dates and exists(select 1 from public.journey_pair_metadata p join public.activities b on b.owner_id=p_owner and b.id::text=case when p.left_id=a.id::text then p.right_id else p.left_id end
      where p.owner_id=p_owner and p.relation='link' and (p.left_id=a.id::text or p.right_id=a.id::text)
       and (p_from is null or greatest(a.ended_at,b.ended_at)>=p_from) and (p_to is null or least(a.started_at,b.started_at)<p_to))))
    and (p_activity is null or coalesce(m.type,a.activity)=p_activity)
    and (p_query='' or position(lower(p_query) in lower(concat_ws(' ',a.title,a.notes,a.collection,array_to_string(a.tags,' '),m.title,array_to_string(m.manual_tags,' '),d.snapshot->'presentation'->>'location',d.snapshot->'presentation'->>'title',(d.snapshot->'presentation'->'tags')::text)))>0
     or exists(select 1 from public.journey_stop_metadata st where st.owner_id=p_owner and (left(st.ref,length(a.id::text)+7)='native:'||a.id::text||':' or left(st.ref,length(a.id::text)+6)='dwell:'||a.id::text||':') and position(lower(p_query) in lower(concat_ws(' ',st.name,array_to_string(st.tags,' '))))>0))
    and (p_before is null or (case p_sort when 'distance' then case when jsonb_typeof(d.snapshot->'summary'->'estimatedMeters')='number' then (d.snapshot->'summary'->>'estimatedMeters')::numeric else a.distance_meters end when 'duration' then a.duration_seconds else 0 end,a.started_at,a.id)<(coalesce(p_before_metric,0),p_before,p_before_id))
   order by metric desc,a.started_at desc,a.id desc limit 51
  ) rows;
  if jsonb_array_length(page)>50 then next_activity:=page->49;end if;
  select coalesce(array_agg(value->>'id' order by ord),'{}') into page_refs from jsonb_array_elements(page) with ordinality t(value,ord) where ord<=50;
  refs:=page_refs;
 end if;
 -- Close explicit relationships and a conservative superset of possible automatic
 -- drive continuations. Time context is independent of pagination or calendar date.
 loop
  previous:=cardinality(refs);
  select coalesce(array_agg(distinct id),'{}') into expanded from (
   select unnest(refs) id
   union select substring(id from 8) from unnest(refs) id where left(id,7)='linked:'
   union select 'linked:'||a.id::text from public.activities a where a.owner_id=p_owner and a.recording_mode='tesla' and a.id::text=any(refs)
   union select p.left_id from public.journey_pair_metadata p where p.owner_id=p_owner and p.relation in ('link','source') and p.right_id=any(refs)
   union select p.right_id from public.journey_pair_metadata p where p.owner_id=p_owner and p.relation in ('link','source') and p.left_id=any(refs)
   union select b.id::text from public.activities a join public.activities b on b.owner_id=a.owner_id
    and (a.recording_mode='tesla')<>(b.recording_mode='tesla')
    and b.started_at<=a.ended_at and a.started_at<=b.ended_at
    where a.owner_id=p_owner and a.id::text=any(refs)
   union
   select n.id::text from public.activities a
   cross join lateral (
    (select b.* from public.activities b where b.owner_id=p_owner and b.activity in ('Driving','Unknown') and (b.started_at,b.id)<(a.started_at,a.id) order by b.started_at desc,b.id desc limit 1)
    union all
    (select b.* from public.activities b where b.owner_id=p_owner and b.activity in ('Driving','Unknown') and (b.started_at,b.id)>(a.started_at,a.id) order by b.started_at,b.id limit 1)
   ) n
   where a.owner_id=p_owner and a.id::text=any(refs) and a.activity in ('Driving','Unknown') and n.activity in ('Driving','Unknown')
    and greatest(a.started_at,n.started_at)-least(a.ended_at,n.ended_at) between interval '0 seconds' and interval '6 hours'
  ) related;
  refs:=expanded;
  if cardinality(refs)>1000 then raise exception 'Journey context exceeds 1000 recordings. Grouping cannot be shown completely for this scope.'; end if;
  exit when cardinality(refs)=previous;
 end loop;
 -- Only detail requests inspect GPS coordinates to find their saved POI records.
 select coalesce(array_agg(distinct place_key),'{}') into detail_places from (
  select to_char((p->>'latitude')::numeric,'FM990.0000')||','||to_char((p->>'longitude')::numeric,'FM990.0000') place_key
  from public.activities a cross join lateral jsonb_array_elements(a.route_points) p
  where a.owner_id=p_owner and p_geometry and a.id::text=any(p_detail_refs)
 ) keys;
 select coalesce(jsonb_agg(jsonb_build_object('domain',domain,'ref',ref,'deleted',deleted,'revision',revision) order by key),'[]'),
  case when count(*)>p_limit then true else false end into changes,changes_more
 from (select *,domain||'|'||ref key from public.journey_metadata_changes
  where owner_id=p_owner and p_since_revision is not null and revision>p_since_revision and revision<=head
   and (p_cursor is null or domain||'|'||ref>p_cursor) order by domain||'|'||ref limit p_limit+1) page;
 if changes_more then changes:= (select jsonb_agg(value order by ord) from jsonb_array_elements(changes) with ordinality t(value,ord) where ord<=p_limit); end if;
 if changes_more then next_cursor:=(changes->(jsonb_array_length(changes)-1)->>'domain')||'|'||(changes->(jsonb_array_length(changes)-1)->>'ref'); end if;

 -- A pair is stored once and is the same merge from either side; the app keys it on
 -- the sorted pair, so it is rebuilt in that same order.
 result:=jsonb_build_object(
  'version',1,'owner',p_owner,'history','[]'::jsonb,
  'links',coalesce((select jsonb_agg(format('[%s,%s]',to_jsonb(left_id),to_jsonb(right_id)) order by left_id,right_id)
   from public.journey_pair_metadata where owner_id=p_owner and (left_id=any(refs) or right_id=any(refs)) and relation='link'),'[]'::jsonb),
  'cuts',coalesce((select jsonb_agg(format('[%s,%s]',to_jsonb(left_id),to_jsonb(right_id)) order by left_id,right_id)
   from public.journey_pair_metadata where owner_id=p_owner and (left_id=any(refs) or right_id=any(refs)) and relation='cut'),'[]'::jsonb),
  'sourceLinks',coalesce((select jsonb_agg(jsonb_build_array(left_id,right_id) order by left_id,right_id)
   from public.journey_pair_metadata where owner_id=p_owner and (left_id=any(refs) or right_id=any(refs)) and relation='source'),'[]'::jsonb),
  'titles',coalesce((select jsonb_object_agg(ref,title) from public.journey_activity_metadata
   where owner_id=p_owner and ref=any(refs) and title is not null),'{}'::jsonb),
  'types',coalesce((select jsonb_object_agg(ref,type) from public.journey_activity_metadata
   where owner_id=p_owner and ref=any(refs) and type is not null),'{}'::jsonb),
  'manualTags',coalesce((select jsonb_object_agg(ref,to_jsonb(manual_tags)) from public.journey_activity_metadata
   where owner_id=p_owner and ref=any(refs) and cardinality(manual_tags)>0),'{}'::jsonb),
  'hiddenTags',coalesce((select jsonb_object_agg(ref,to_jsonb(hidden_tags)) from public.journey_activity_metadata
   where owner_id=p_owner and ref=any(refs) and cardinality(hidden_tags)>0),'{}'::jsonb),
  'enriched',coalesce((select jsonb_object_agg(ref,to_jsonb(enriched_at)) from public.journey_activity_metadata
   where owner_id=p_owner and ref=any(refs) and enriched_at is not null),'{}'::jsonb),
  'places',coalesce((select jsonb_object_agg(ref,lookup) from public.journey_place_metadata where owner_id=p_owner and ref=any(detail_places||p_place_refs)),'{}'::jsonb),
  'roads',coalesce((select jsonb_object_agg(ref,record) from public.journey_road_metadata where owner_id=p_owner and exists(select 1 from unnest(p_detail_refs) id where left(ref,length(id)+1)=id||':')),'{}'::jsonb),
  'distanceSummaries',coalesce((select jsonb_object_agg(ref,case when ref=any(p_detail_refs) then snapshot else snapshot-'summary'||jsonb_build_object('listOnly',true,'summary',case when jsonb_typeof(snapshot->'summary')='object' then (snapshot->'summary')-'gaps'||jsonb_build_object('gaps','[]'::jsonb) else 'null'::jsonb end) end) from public.journey_distance_summary where owner_id=p_owner and ref=any(refs)),'{}'::jsonb),
  -- An edit states what it changed; a flag that is off is absent, not false, so the
  -- value the app sees is the same whether it came from here or from a local edit.
  'stopEdits',coalesce((select jsonb_object_agg(ref,jsonb_strip_nulls(jsonb_build_object(
    'name',name,
    'tags',case when cardinality(tags)>0 then to_jsonb(tags) end,
    'replaceTags',case when replace_tags then 'true'::jsonb end,
    'ignored',case when ignored then 'true'::jsonb end)))
   from public.journey_stop_metadata s where owner_id=p_owner and exists(select 1 from unnest(refs) id where left(s.ref,length(id)+7)='native:'||id||':' or left(s.ref,length(id)+6)='dwell:'||id||':' or s.ref in (select format('[%s,%s]',to_jsonb(left_id),to_jsonb(right_id)) from public.journey_pair_metadata where owner_id=p_owner and (left_id=id or right_id=id)))),'{}'::jsonb),
  'enrichFrom',to_jsonb(state.enrich_from),
  'savedPlaces',case when cardinality(p_refs)=0 and not p_list and p_since_revision is null then (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind,'latitude',latitude,'longitude',longitude,'radius',radius)),'[]'::jsonb) from public.saved_places where owner_id=p_owner) end,
  'activityRows',coalesce((select jsonb_agg(jsonb_build_object(
    'id',a.id,'owner_id',a.owner_id,'title',a.title,'activity',a.activity,'recording_mode',a.recording_mode,
    'started_at',a.started_at,'ended_at',a.ended_at,'duration_seconds',a.duration_seconds,'distance_meters',a.distance_meters,
    'vehicle',a.vehicle,'vehicle_id',a.vehicle_id,'provider_vehicle_id',(select v.tesla_vehicle_id from public.vehicles v where v.owner_id=p_owner and v.id=a.vehicle_id),'equipment',a.equipment,'tags',a.tags,'collection',a.collection,'visibility',a.visibility,
    'photos',case when p_geometry and a.id::text=any(p_detail_refs) then (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'caption',m.caption,'latitude',m.latitude,'longitude',m.longitude,'locationSource',m.location_source)),'[]'::jsonb) from public.media_assets m where m.owner_id=p_owner and m.activity_id=a.id) end,
    'user_corrected',a.user_corrected,'revision',a.revision,'updated_at',a.updated_at,'route_points',case when p_geometry and a.id::text=any(p_detail_refs) then a.route_points end,
    'notes',case when p_geometry and a.id::text=any(p_detail_refs) then a.notes end,'description',case when p_geometry and a.id::text=any(p_detail_refs) then a.description end,
    'classification',case when p_geometry and a.id::text=any(p_detail_refs) then a.classification else jsonb_build_object('journeyStops',jsonb_build_object('version',1,'destinationStop',a.classification->'journeyStops'->'destinationStop')) end,
    'view_metadata',case when p_geometry and a.id::text=any(p_detail_refs) then a.view_metadata else jsonb_build_object('startPlace',a.view_metadata->'startPlace','endPlace',a.view_metadata->'endPlace','visibleRouteStart',a.view_metadata->'visibleRouteStart','visibleRouteEnd',a.view_metadata->'visibleRouteEnd') end,
    'point_count',jsonb_array_length(a.route_points),'firstPoint',a.route_points->0,'lastPoint',a.route_points->-1))
    from public.activities a where a.owner_id=p_owner and a.id::text=any(refs)),'[]'::jsonb),
  'recordsExist',exists(select 1 from public.journey_activity_metadata where owner_id=p_owner) or exists(select 1 from public.journey_pair_metadata where owner_id=p_owner) or exists(select 1 from public.journey_stop_metadata where owner_id=p_owner) or exists(select 1 from public.journey_place_metadata where owner_id=p_owner) or exists(select 1 from public.journey_road_metadata where owner_id=p_owner) or exists(select 1 from public.journey_distance_summary where owner_id=p_owner),
  'pageRefs',to_jsonb(page_refs),'nextActivity',next_activity,
  'unavailableRefs',to_jsonb(array(select missing.ref from unnest(refs) missing(ref) where left(missing.ref,7)<>'linked:' and not exists(select 1 from public.activities a where a.owner_id=p_owner and a.id::text=missing.ref))),
  'scope',to_jsonb(refs),'details',to_jsonb(p_detail_refs),'invalidations',changes,'next',to_jsonb(next_cursor),'atRevision',to_jsonb(head),'complete',true,
  'revision',to_jsonb(state.revision),
  'updatedAt',to_jsonb(state.updated_at)
 );
 return result;
end $$;

revoke all on function public.journey_metadata_date_page(uuid,text[],boolean,text[],integer,text,integer,integer,text[],boolean,timestamptz,timestamptz,timestamptz,uuid,text,text,text,numeric,boolean,text,text[],text[],boolean) from public,anon,authenticated;
grant execute on function public.journey_metadata_date_page(uuid,text[],boolean,text[],integer,text,integer,integer,text[],boolean,timestamptz,timestamptz,timestamptz,uuid,text,text,text,numeric,boolean,text,text[],text[],boolean) to authenticated;
create or replace function public.journey_metadata_snapshot(p_owner uuid,p_refs text[],p_detail_refs text[] default '{}',p_since_revision integer default null,p_cursor text default null,p_at_revision integer default null,p_limit integer default 500,p_place_refs text[] default '{}',p_list boolean default false,p_from timestamptz default null,p_to timestamptz default null,p_before timestamptz default null,p_before_id uuid default null,p_query text default '',p_activity text default null,p_sort text default 'newest',p_before_metric numeric default null,p_geometry boolean default false,p_equipment text default null,p_favourite_refs text[] default null,p_archived_refs text[] default '{}',p_show_archived boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
 select public.journey_metadata_date_page(p_owner,p_refs,false,p_detail_refs,p_since_revision,p_cursor,p_at_revision,p_limit,p_place_refs,p_list,p_from,p_to,p_before,p_before_id,p_query,p_activity,p_sort,p_before_metric,p_geometry,p_equipment,p_favourite_refs,p_archived_refs,p_show_archived)
$$;

commit;
