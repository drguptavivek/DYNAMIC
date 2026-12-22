import { eq, sql } from "drizzle-orm";
import { schema } from "../db";
import { getDb } from "../lib/dbContext";
import { appendAreaScopeCondition } from "../lib/areaScope";
import type { JwtPayload } from "../middleware/auth";
import { getEffectiveFormAnswers } from "./effectiveFormAnswers";
import { pefContextSourceSql, uploadedImageIds } from "./pffUltrasoundContext";

export async function pregnancyHasUltrasoundImages(row: any, excludingResponseId?: string): Promise<boolean> {
  const candidates = await getDb().execute(sql`select distinct f.*,a.question_name image_question,a.attachment_id image_attachment_id from form_responses f
    join form_attachments a on a.form_response_id=f.form_response_id
    where coalesce(f.response_status,'primary')='primary' and f.household_id=${row.household_id}
      and f.site_id=${row.site_id} and f.locality_code=${row.locality_code}
      and a.woman_id=${row.context_woman_id} and a.household_id=f.household_id and a.form_code=f.form_code
      and a.uploaded_by_user_id=f.submitted_by_user_id
      and ((f.form_code='PEF' and a.question_name='pef_ultrasound_reports')
        or (f.form_code='PFF' and a.question_name in ('pff_first_ultrasound_report_image','pff_additional_ultrasound_reports'))
        or (f.form_code='UF' and a.question_name='uf_ultrasound_reports'))
      and ((f.form_code='PEF' and f.form_response_id=${row.form_response_id})
        or (f.form_code in ('PFF','UF') and (f.subject_id=${row.context_pregnancy_id}
          or f.answers_json->>(lower(f.form_code)||'_pregnancy_id')=${row.context_pregnancy_id})))`);
  for (const response of candidates.rows as any[]) {
    if (response.form_response_id === excludingResponseId) continue;
    if (uploadedImageIds((await getEffectiveFormAnswers(response))[response.image_question]).has(response.image_attachment_id)) return true;
  }
  return false;
}
export async function ownedEnrolledPefs(actor: JwtPayload, limit: number, offset: number, pregnancyId?: string) {
  const conditions: any[] = [eq(schema.formResponses.submitted_by_user_id,actor.sub)];
  await appendAreaScopeCondition(actor,schema.formResponses,conditions);
  if (pregnancyId) conditions.push(sql`p.pregnancy_id=${pregnancyId}`);
  conditions.push(sql`p.enrollment_date is not null and p.pregnancy_status in ('active','enrolled')`);
  return (await getDb().execute(pefContextSourceSql(conditions,limit,offset))).rows as any[];
}

export async function assertLegacyUfContext(actor: JwtPayload,pregnancyId:string,householdId:string,taskKey?:string) {
 const conditions:any[]=[eq(schema.formResponses.submitted_by_user_id,actor.sub),eq(schema.formResponses.household_id,householdId),sql`p.pregnancy_id=${pregnancyId}`,sql`p.enrollment_date is not null`];
 await appendAreaScopeCondition(actor,schema.formResponses,conditions);
 const rows=(await getDb().execute(pefContextSourceSql(conditions,1000,0))).rows as any[];
 if(!rows.length)throw new Error("Legacy UF requires your accepted PEF in the same assigned pregnancy");
 if(taskKey){const p=taskKey.split("|");if(p.length!==7||p[0]!==householdId||p[1]!=="pregnancy"||p[2]!==pregnancyId||p[3]!=="UF"||p[4]!=="UF-pregnancy-enrolled"||!rows.some(row=>String(row.context_enrollment_date).slice(0,10)===p[5])||!p[6]||p[6].length>50)throw new Error("Legacy UF task key mismatch");}
 return rows[0];
}
export async function buildPregnantWomen(rows: any[]) {
  const unique = [...new Map(rows.map(row => [row.context_pregnancy_id,row])).values()];
  return Promise.all(unique.map(async row => ({ pregnancy_id:row.context_pregnancy_id,woman_id:row.context_woman_id,
    household_id:row.household_id,site_id:row.site_id,locality_code:row.locality_code,
    woman_name:(await getEffectiveFormAnswers(row)).pef_woman_name || "",enrollment_date:row.context_enrollment_date,
    pef_form_response_id:row.form_response_id,enrolled_by_user_id:row.submitted_by_user_id,
    has_ultrasound_images:await pregnancyHasUltrasoundImages(row) })));
}
export async function assertContextualUufAllowed(actor: JwtPayload, pregnancyId: string | undefined, householdId: string, womanId?: string, responseId?: string, allowExistingImages = false) {
  const rows = (await ownedEnrolledPefs(actor,1000,0,pregnancyId)).filter(row => row.household_id===householdId && (!womanId || row.context_woman_id===womanId));
  const ids = new Set(rows.map(row=>row.context_pregnancy_id));
  if (ids.size!==1) throw new Error("UUF requires your completed PEF in an assigned active pregnancy");
  if (!allowExistingImages && await pregnancyHasUltrasoundImages(rows[0],responseId)) throw new Error("Ultrasound images already exist for this pregnancy");
  return rows[0];
}

export function assertUploadedUufReferences(answers: any, attachments: any[], identity: {responseId:string;householdId:string;womanId:string;userId:string}) {
  if (answers?.uf_upload_only !== true) throw new Error("Contextual UUF must be upload-only");
  const ids=uploadedImageIds(answers.uf_ultrasound_reports);
  if (!ids.size) throw new Error("Upload at least one ultrasound image before submitting UUF");
  const valid=new Set(attachments.filter(a=>a.form_response_id===identity.responseId && a.form_code==='UF' && a.question_name==='uf_ultrasound_reports' && a.household_id===identity.householdId && a.woman_id===identity.womanId && a.uploaded_by_user_id===identity.userId).map(a=>a.attachment_id));
  if ([...ids].some(id=>!valid.has(id))) throw new Error("UUF image has not been uploaded for this submission");
}

export function assertLegacyUfUploadReferences(taskKey:string|undefined,answers:any,attachments:any[],identity:{responseId:string;householdId:string;womanId:string;userId:string}){
 if(!taskKey)throw new Error("Upload-only legacy UF requires its stable historical task key");
 assertUploadedUufReferences(answers,attachments,identity);
}

export function hasUnresolvedTaskReference(taskId:unknown,taskKey:unknown,canonicalTask:unknown,verifiedLegacyUf:boolean):boolean{
 return !!(taskId||taskKey)&&!canonicalTask&&!verifiedLegacyUf;
}
