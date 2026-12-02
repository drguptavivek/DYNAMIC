import {createHash, randomUUID} from "node:crypto";
import {and, eq, or, sql} from "drizzle-orm";
import {z} from "zod";
import {db, schema} from "../db";
import {getDb, runWithDb} from "../lib/dbContext";
import {BhqFormCorrectionError, bhqCorrectionLockedFields, getBhqCorrectionDefinition, validateBhqDraftCorrectionAnswers} from "./bhqFormCorrection";
import {createBhqDraftChanges,mergeBhqDraftCorrections} from "../../../../shared/bhqDraftCorrections.cjs";

type Draft = typeof schema.questionnaireDrafts.$inferSelect;
type Answers = Record<string, any>;
const roles = ["central_admin", "site_data_manager", "site_research_scientist"];
const today = () => new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const payloadSchema = z.object({draft_id:z.string().min(1).max(200),answers:z.record(z.unknown()),reason:z.string().trim().min(1).max(1000),preview_token:z.string().regex(/^[a-f0-9]{64}$/).optional()}).strict();
function parse(input:unknown) {
  const result=payloadSchema.safeParse(input);
  if(!result.success || JSON.stringify(result.data.answers).length>500000) throw new BhqFormCorrectionError(400,"INVALID_DRAFT_CORRECTION","Provide the draft, corrected answers and a verification reason of 1-1000 characters");
  return result.data;
}
async function actorScope(actorId:string) {
  const [actor]=await getDb().select().from(schema.users).where(eq(schema.users.user_id,actorId)).for("share");
  if(!actor?.active || !roles.includes(actor.role)) throw new BhqFormCorrectionError(403,"FORBIDDEN","Current user cannot correct BHQ drafts");
  if(actor.role!=="central_admin" && actor.staff_id) {
    const [profile]=await getDb().select().from(schema.dataAccessProfiles).where(eq(schema.dataAccessProfiles.staff_id,actor.staff_id)).for("share");
    if(profile && (!profile.can_access_pii || !profile.can_access_raw_crfs)) throw new BhqFormCorrectionError(403,"FORBIDDEN","PII and raw questionnaire access are required");
  }
  const assignments=await getDb().select().from(schema.userAreaAssignments).where(eq(schema.userAreaAssignments.user_id,actorId)).for("share");
  const areas=assignments.filter(area=>area.role===actor.role && area.site_id===actor.site_id && (!area.active_from || area.active_from<=today()) && (!area.active_to || area.active_to>=today())).sort((a,b)=>a.assignment_id.localeCompare(b.assignment_id));
  return {actor,areas};
}
function areaCondition(scope:Awaited<ReturnType<typeof actorScope>>) {
  return scope.actor.role==="central_admin" ? sql`true` : or(...scope.areas.map(area=>and(eq(schema.questionnaireDrafts.site_id,area.site_id),eq(schema.questionnaireDrafts.locality_code,area.locality_code)))) || sql`false`;
}
function assertDraftScope(draft:Draft,scope:Awaited<ReturnType<typeof actorScope>>) {
  if(scope.actor.role!=="central_admin" && !scope.areas.some(area=>area.site_id===draft.site_id && area.locality_code===draft.locality_code)) throw new BhqFormCorrectionError(403,"OUT_OF_SCOPE","BHQ draft is outside the user's assigned site and villages");
}
export const bhqDraftLockKey=(contextKey:string)=>`bhq-draft|${contextKey}`;
export function mergeBhqDraftBackup(incoming:Record<string,any>,existing?:Draft) {
  const state={...(incoming.completion_state||{})};
  delete state.bhq_admin_corrections; delete state.bhq_admin_conflicts;
  const local={...incoming,form_code:"HHQ",user_id:String(incoming.user_id),draft_status:String(incoming.draft_status||"active"),updated_at:String(incoming.updated_at),json_payload:incoming.json_payload||{},completion_state:state};
  if(!existing) {delete state.bhq_admin_revision;return local;}
  if(existing.user_id!==local.user_id || existing.form_code!=="HHQ") throw new Error("BHQ draft identity does not match");
  if(existing.draft_status!=="active" && local.draft_status==="active") throw new Error("A finalized or discarded BHQ draft cannot become active again");
  const server={...mapDraftForCorrectionSync(existing),completion_state:existing.completion_state as Answers||{}};
  const result=mergeBhqDraftCorrections(local,server);
  result.completion_state.bhq_admin_corrections=server.completion_state.bhq_admin_corrections||[];
  if(local.draft_status!=="active") result.completion_state.bhq_admin_conflicts=server.completion_state.bhq_admin_conflicts||[];
  return result;
}
function mapDraftForCorrectionSync(draft:Draft) {
  return {form_code:draft.form_code,user_id:draft.user_id,draft_status:draft.draft_status,updated_at:draft.client_updated_at.toISOString(),json_payload:draft.json_payload,completion_state:draft.completion_state};
}
async function withDraft<T>(draftId:string,actorId:string,work:(draft:Draft,scope:Awaited<ReturnType<typeof actorScope>>,snapshot:unknown)=>Promise<T>) {
  return getDb().transaction(async tx=>runWithDb(tx as unknown as typeof db,async()=>{
    const scope=await actorScope(actorId);
    const [known]=await tx.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,draftId));
    if(!known) throw new BhqFormCorrectionError(404,"DRAFT_NOT_FOUND","BHQ draft not found");
    assertDraftScope(known,scope);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${bhqDraftLockKey(known.context_key)},0))`);
    // Use the same opportunity lock as accepted BHQ ingest and final-answer corrections.
    if(known.household_id) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`form-opportunity|HHQ|${known.household_id}`},0))`);
    const [draft]=await tx.select().from(schema.questionnaireDrafts).where(eq(schema.questionnaireDrafts.draft_id,draftId)).for("update");
    if(!draft || draft.context_key!==known.context_key) throw new BhqFormCorrectionError(409,"STALE_DRAFT","The draft context changed. Reload it before correcting");
    assertDraftScope(draft,scope);
    if(draft.form_code!=="HHQ" || draft.draft_status!=="active" || draft.submitted_form_response_id || !draft.household_id) throw new BhqFormCorrectionError(409,"DRAFT_NOT_ACTIVE","Only active backed-up BHQ drafts can be corrected");
    const answers=draft.json_payload as Answers;
    if(!answers || typeof answers!=="object" || Array.isArray(answers) || (answers.hhq_household_id && answers.hhq_household_id!==draft.household_id)) throw new BhqFormCorrectionError(409,"DRAFT_CONTEXT_CHANGED","The draft answers need household identity review before correction");
    const tasks=draft.task_id ? await tx.select().from(schema.followUpTasks).where(eq(schema.followUpTasks.task_id,draft.task_id)).for("share") : [];
    const responses=await tx.select().from(schema.formResponses).where(and(eq(schema.formResponses.form_code,"HHQ"),eq(schema.formResponses.household_id,draft.household_id))).for("share");
    if(tasks.some(task=>task.completed_at || ["completed","cancelled","superseded","closed","closed_final_reason"].includes(task.status||"")) || responses.some(response=>(response.response_status??"primary")==="primary" && (!draft.task_id || response.task_id===draft.task_id))) throw new BhqFormCorrectionError(409,"DRAFT_FINALIZED","This BHQ opportunity has already ended. Correct the submitted BHQ instead");
    return work(draft,scope,{draft,scope,tasks,responses});
  }));
}
export async function listBhqDraftCorrections(actorId:string,query:Record<string,unknown>={}) {
  const filters=z.object({site_id:z.coerce.number().int().positive().optional(),locality_code:z.string().max(100).optional(),user_id:z.string().max(200).optional(),search:z.string().max(200).optional(),page:z.coerce.number().int().positive().default(1),page_size:z.coerce.number().int().min(1).max(100).default(50)}).safeParse(query);
  if(!filters.success) throw new BhqFormCorrectionError(400,"INVALID_FILTER","Invalid BHQ draft filter");
  return getDb().transaction(async tx=>runWithDb(tx as unknown as typeof db,async()=>{
    const scope=await actorScope(actorId),d=schema.questionnaireDrafts;
    const rows=await tx.select({draft_id:d.draft_id,household_id:d.household_id,household_head_name:sql<string>`coalesce(${d.json_payload}->>'hhq_household_head_name',${schema.households.household_head_name},'')`,user_id:d.user_id,username:schema.users.username,display_name:schema.users.display_name,site_id:d.site_id,site_name:schema.studySites.site_name,locality_code:d.locality_code,locality_name:schema.studyLocalities.locality_name,updated_at:d.server_updated_at})
      .from(d).leftJoin(schema.users,eq(schema.users.user_id,d.user_id)).leftJoin(schema.households,eq(schema.households.household_id,d.household_id)).leftJoin(schema.studySites,eq(schema.studySites.site_id,d.site_id)).leftJoin(schema.studyLocalities,and(eq(schema.studyLocalities.site_id,d.site_id),eq(schema.studyLocalities.locality_code,d.locality_code)))
      .where(and(eq(d.form_code,"HHQ"),eq(d.draft_status,"active"),sql`${d.submitted_form_response_id} is null`,areaCondition(scope))).orderBy(d.household_id,d.user_id);
    const f=filters.data,search=f.search?.trim().toLowerCase();
    const filtered=rows.filter(row=>(!f.site_id||row.site_id===f.site_id)&&(!f.locality_code||row.locality_code===f.locality_code)&&(!f.user_id||row.user_id===f.user_id)&&(!search||[row.household_id,row.household_head_name,row.username,row.display_name].some(value=>value?.toLowerCase().includes(search))));
    return {rows:filtered.slice((f.page-1)*f.page_size,f.page*f.page_size),total:filtered.length,page:f.page,page_size:f.page_size,
      sites:[...new Map(rows.map(row=>[row.site_id,{site_id:row.site_id,site_name:row.site_name||String(row.site_id)}])).values()],
      villages:[...new Map(rows.map(row=>[`${row.site_id}|${row.locality_code}`,{site_id:row.site_id,locality_code:row.locality_code,locality_name:row.locality_name||row.locality_code}])).values()],
      users:[...new Map(rows.map(row=>[row.user_id,{user_id:row.user_id,username:row.username||row.user_id,display_name:row.display_name}])).values()]};
  }));
}
export async function getBhqDraftCorrectionContext(draftId:string,actorId:string) {
  return withDraft(draftId,actorId,async draft=>({draft_id:draft.draft_id,household_id:draft.household_id,form_version:draft.form_version,definition:getBhqCorrectionDefinition(),answers:draft.json_payload,locked_fields:bhqCorrectionLockedFields,conflicts:(draft.completion_state as Answers)?.bhq_admin_conflicts||[]}));
}
function plan(draft:Draft,snapshot:unknown,input:ReturnType<typeof parse>) {
  if(input.draft_id!==draft.draft_id) throw new BhqFormCorrectionError(409,"STALE_DRAFT","The draft changed. Reload before correcting");
  const answers=validateBhqDraftCorrectionAnswers(draft.json_payload as Answers,input.answers,draft.household_id!);
  const changes=createBhqDraftChanges(draft.json_payload as Answers,answers);
  const warnings=changes.length ? [] : ["No answers have changed."];
  const preview_token=createHash("sha256").update(JSON.stringify({snapshot,answers,reason:input.reason})).digest("hex");
  const fields=new Map<string,any>();
  const collect=(node:any)=>{if(node.name)fields.set(node.name,node);for(const key of ["pages","elements","templateElements","items"])for(const child of node[key]||[])collect(child);};collect(getBhqCorrectionDefinition());
  const label=(path:(string|number)[])=>{
    const name=String(path[path.length-1]),field=fields.get(name),title=typeof field?.title==="string"?field.title:field?.title?.default;
    const member=path[0]==="hhq_household_members" && typeof path[1]==="number" ? answers.hhq_household_members?.[path[1]] : null;
    const readable=(title||({hhq_contact_mobile:"Contact phone numbers",hhq_total_household_members:"Total household members",hhq_total_eligible_women:"Total eligible women"} as Record<string,string>)[name]||name.replace(/^hhq_|^member_/g,"").replaceAll("_"," ")).replace(/\{panel\.([^}]+)\}/g,(_text:string,key:string)=>String(member?.[key]||""));
    return member?`Member ${Number(path[1])+1}: ${readable}`:readable;
  };
  return {answers,patches:changes,preview_token,can_apply:!warnings.length,warnings,tasks_to_create:[],tasks_to_withdraw:[],changes:changes.map(change=>({field:change.path.join("."),label:label(change.path),old_value:change.before??null,new_value:change.after??null}))};
}
export async function previewBhqDraftCorrection(draftId:string,actorId:string,body:unknown) {
  const input=parse(body);
  return withDraft(draftId,actorId,async(draft,_scope,snapshot)=>{const {answers,patches,...result}=plan(draft,snapshot,input);return result;});
}
export async function applyBhqDraftCorrection(draftId:string,actorId:string,body:unknown) {
  const input=parse(body);
  if(!input.preview_token) throw new BhqFormCorrectionError(400,"PREVIEW_REQUIRED","Preview the BHQ draft correction before saving");
  return withDraft(draftId,actorId,async(draft,_scope,snapshot)=>{
    const preview=plan(draft,snapshot,input);
    if(preview.preview_token!==input.preview_token) throw new BhqFormCorrectionError(409,"STALE_PREVIEW","The draft changed. Reload and preview again");
    if(!preview.can_apply) throw new BhqFormCorrectionError(409,"CORRECTION_REQUIRES_REVIEW",preview.warnings.join(" "));
    const now=new Date(),revision=randomUUID(),state={...(draft.completion_state as Answers||{})};
    const history=Array.isArray(state.bhq_admin_corrections)?state.bhq_admin_corrections:[];
    if(history.length>=100) throw new BhqFormCorrectionError(409,"DRAFT_REVIEW_REQUIRED","This draft needs review before further corrections");
    state.bhq_admin_corrections=[...history,{revision,changes:preview.patches}];
    if((draft.json_payload as Answers).hhq_language_questionnaire!==preview.answers.hhq_language_questionnaire) state.locale=({1:"hi",2:"kn",3:"mr",4:"ta",5:"te",7:"default"} as Record<number,string>)[Number(preview.answers.hhq_language_questionnaire)];
    await getDb().update(schema.questionnaireDrafts).set({json_payload:preview.answers,completion_state:state,server_updated_at:now}).where(eq(schema.questionnaireDrafts.draft_id,draftId));
    await getDb().insert(schema.adminCorrections).values({id:revision,entity_type:"questionnaire_draft",entity_id:draftId,field:"answers_json",old_value:JSON.stringify(draft.json_payload),new_value:JSON.stringify(preview.answers),reason:input.reason,corrected_by:actorId,corrected_at:now});
    await getDb().insert(schema.adminCorrectionEvents).values({correction_event_id:revision,site_id:draft.site_id,subject_type:"questionnaire_draft",subject_id:draftId,field_name:"answers_json",old_value:JSON.stringify(draft.json_payload),new_value:JSON.stringify(preview.answers),reason_code:"bhq_draft_correction",reason_text:input.reason,source_reference:`questionnaire_drafts:${draftId}`,corrected_by_user_id:actorId,corrected_at:now,created_at:now});
    return {message:"BHQ draft correction saved. Ask the field worker to sync, then reopen the draft to continue from the saved section. No tasks were generated.",correction_ids:[revision],created_tasks:0,withdrawn_tasks:0};
  });
}
