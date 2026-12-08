revoke execute on function public.get_stop_suggestion(text),
  public.suggestion_calls_today(), public.record_stop_suggestion(text, text)
  from public, anon, authenticated;

grant execute on function public.get_stop_suggestion(text),
  public.suggestion_calls_today(), public.record_stop_suggestion(text, text)
  to service_role;
