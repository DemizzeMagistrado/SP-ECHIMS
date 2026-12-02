import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { NOTIFICATION_MODULES } from "@/lib/notification-preferences";

type NotificationContext = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
};

async function authorize(): Promise<NotificationContext | NextResponse> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user)
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { data: profile, error } = await supabase
    .from("users")
    .select("account_status")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("Notification account lookup error:", error);
    return NextResponse.json(
      { error: "Unable to verify account." },
      { status: 500 },
    );
  }
  if (!profile || profile.account_status !== "ACTIVE") {
    return NextResponse.json(
      { error: "Account is not active." },
      { status: 403 },
    );
  }
  return { supabase, userId: user.id };
}

// Read the grouped feed; keep recipient filters on both list and count.
export async function GET() {
  try {
    const context = await authorize();
    if (context instanceof NextResponse) return context;
    const { supabase, userId } = context;
    // Settings › Notifications: sources this user hid from the bell (list and unread count).
    const preference = await supabase.from("user_notification_preference").select("muted_modules").eq("user_id", userId).maybeSingle();
    const muted = ((preference.data?.muted_modules ?? []) as string[]).filter((m) => NOTIFICATION_MODULES.includes(m));
    const shown = <Q extends { or: (filter: string) => Q }>(query: Q) =>
      muted.length ? query.or(`source_module.is.null,source_module.not.in.(${muted.join(",")})`) : query;
    const [listResult, countResult, transferList, transferCount] = await Promise.all([
      shown(supabase
        .from("alert_notification_feed")
        .select(
          `
        alert_id, alert_type, alert_message, severity, status,
        created_at, read_at, source_module, schedule_id, child_id
      `,
        )
        .eq("recipient_id", userId)
        .neq("status", "RESOLVED"))
        .order("created_at", { ascending: false })
        .order("alert_id", { ascending: false })
        .limit(50),
      shown(supabase
        .from("alert_notification_feed")
        .select("alert_id", { count: "exact", head: true })
        .eq("recipient_id", userId)
        .eq("status", "UNREAD")),
      shown(supabase.from('child_worker_notice_feed').select('alert_id,alert_type,alert_message,severity,status,created_at,read_at,source_module,child_id').eq('recipient_id',userId).neq('status','RESOLVED')).order('created_at',{ascending:false}).order('alert_id',{ascending:false}).limit(50),
      shown(supabase.from('child_worker_notice_feed').select('alert_id',{count:'exact',head:true}).eq('recipient_id',userId).eq('status','UNREAD')),
    ]);
    if (listResult.error || countResult.error || transferList.error || transferCount.error) {
      console.error(
        "Notification load error:",
        listResult.error ?? countResult.error,
      );
      return NextResponse.json(
        { error: "Unable to load notifications." },
        { status: 500 },
      );
    }
    return NextResponse.json(
      {
        notifications: [...(listResult.data??[]),...(transferList.data??[])].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)) || b.alert_id-a.alert_id).slice(0,50),
        unreadCount: (countResult.count??0)+(transferCount.count??0),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Notifications GET error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred." },
      { status: 500 },
    );
  }
}

// Write only to the original alert table. The feed is read-only.
export async function PATCH(request: Request) {
  try {
    const context = await authorize();
    if (context instanceof NextResponse) return context;
    const { supabase, userId } = context;
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Request body must be valid JSON." },
        { status: 400 },
      );
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400 },
      );
    }
    const body = payload as Record<string, unknown>;
    if(typeof body.alertId==='number' && Number.isSafeInteger(body.alertId) && body.alertId>0){
      const notice=await supabase.from('child_worker_notice_feed').select('alert_id,source_module').eq('alert_id',body.alertId).eq('recipient_id',userId).maybeSingle();
      if(notice.error)return NextResponse.json({error:'Unable to inspect notification.'},{status:500});
      if(notice.data?.source_module==='CHILD_AGE_ARCHIVE'){
        if(body.action==='RESOLVE' || (body.status!=='READ' && body.status!=='UNREAD'))return NextResponse.json({error:'Age-out is automatic. Use READ or UNREAD; review continuing care in the child profile.'},{status:400});
        const changed=await supabase.rpc('echims_mark_age_archive_notice',{p_alert_id:body.alertId,p_status:body.status});
        if(changed.error)return NextResponse.json({error:'Unable to update this age-archive notification.'},{status:403});
        return NextResponse.json({message:'Notification updated.',notification:{alert_id:body.alertId,status:body.status}},{headers:{'Cache-Control':'private, no-store'}});
      }
      if(notice.data){
        if(body.action==='RESOLVE')return NextResponse.json({error:'Accept, reject or cancel through the transfer inbox. Marking a notification read does not complete the transfer.'},{status:400});
        if(body.status!=='READ' && body.status!=='UNREAD')return NextResponse.json({error:'Use READ or UNREAD.'},{status:400});
        const changed=await supabase.rpc('echims_mark_transfer_notice',{p_alert_id:body.alertId,p_status:body.status});
        if(changed.error)return NextResponse.json({error:'Unable to update this transfer notification.'},{status:403});
        return NextResponse.json({message:'Notification updated.',notification:{alert_id:body.alertId,status:body.status}},{headers:{'Cache-Control':'private, no-store'}});
      }
    }
    if (body.action === "RESOLVE") {
      if (
        typeof body.alertId !== "number" ||
        !Number.isSafeInteger(body.alertId) ||
        body.alertId <= 0 ||
        body.reviewed !== true
      ) {
        return NextResponse.json(
          {
            error:
              "Confirm that you reviewed and completed the alert follow-up.",
          },
          { status: 400 },
        );
      }
      const { data, error } = await supabase
        .from("alert")
        .update({ status: "RESOLVED" })
        .eq("alert_id", body.alertId)
        .eq("recipient_id", userId)
        .select("alert_id, status, read_at, resolved_by, resolved_at")
        .maybeSingle();
      if (error) {
        console.error("Alert resolution:", error);
        return NextResponse.json(
          {
            error:
              error.code === "42501"
                ? "You cannot resolve this alert outside your active assignment."
                : error.code === "22023"
                  ? error.message
                  : "Unable to resolve this alert.",
          },
          {
            status:
              error.code === "42501" ? 403 : error.code === "22023" ? 400 : 500,
          },
        );
      }
      if (!data)
        return NextResponse.json(
          {
            error:
              "Assigned alert not found or outside your active work scope.",
          },
          { status: 403 },
        );
      return NextResponse.json({
        message: "Alert resolved and handler recorded.",
        notification: data,
      });
    }
    if (body.action === "MARK_ALL_READ") {
      const { error } = await supabase
        .from("alert")
        .update({ status: "READ" })
        .eq("recipient_id", userId)
        .eq("status", "UNREAD");
      if (error) {
        console.error("Mark all notifications read error:", error);
        return NextResponse.json(
          { error: "Unable to mark notifications as read." },
          { status: 500 },
        );
      }
      const visible=await supabase.from('child_worker_notice_feed').select('alert_id').eq('recipient_id',userId).eq('status','UNREAD').eq('source_module','CHILD_TRANSFER').limit(1);
      if(visible.error)return NextResponse.json({error:'Unable to load transfer notices.'},{status:500});
      if(visible.data?.length){const extra=await supabase.rpc('echims_mark_transfer_notice',{p_alert_id:null,p_status:'READ'});if(extra.error)return NextResponse.json({error:'Unable to mark transfer notices read.'},{status:500});}
      const ageVisible=await supabase.from('child_age_archive_notice').select('alert_id').eq('recipient_id',userId).eq('status','UNREAD').limit(1);
      if(ageVisible.error)return NextResponse.json({error:'Unable to inspect age archive notices.'},{status:500});
      if(ageVisible.data?.length){const extra=await supabase.rpc('echims_mark_age_archive_notice',{p_alert_id:null,p_status:'READ'});if(extra.error)return NextResponse.json({error:'Unable to mark age archive notices read.'},{status:500});}
      return NextResponse.json({ message: "Notifications marked as read." });
    }
    if (
      typeof body.alertId !== "number" ||
      !Number.isSafeInteger(body.alertId) ||
      body.alertId <= 0 ||
      (body.status !== "READ" && body.status !== "UNREAD")
    ) {
      return NextResponse.json(
        { error: "A valid alertId and READ or UNREAD status are required." },
        { status: 400 },
      );
    }
    const { data, error } = await supabase
      .from("alert")
      .update({ status: body.status })
      .eq("alert_id", body.alertId)
      .eq("recipient_id", userId)
      .select("alert_id, status, read_at")
      .maybeSingle();
    if (error) {
      console.error("Notification update error:", error);
      return NextResponse.json(
        { error: "Unable to update notification." },
        { status: 500 },
      );
    }
    if (!data)
      return NextResponse.json(
        { error: "Notification not found or inaccessible." },
        { status: 404 },
      );
    return NextResponse.json({
      message: "Notification updated.",
      notification: data,
    });
  } catch (error) {
    console.error("Notifications PATCH error:", error);
    return NextResponse.json(
      { error: "An unexpected error occurred." },
      { status: 500 },
    );
  }
}
