-- LOCAL-only cleanup paired with order3441_admin_list_performance_fixture.sql.
begin;
delete from public.works where slug like 'order3441-perf-work-%';
delete from public.artists where slug like 'order3441-perf-artist-%';
delete from public.venues where slug like 'order3441-perf-venue-%';
commit;

analyze public.venues;
analyze public.artists;
analyze public.works;
