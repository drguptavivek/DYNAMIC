import { and, eq, sql, type SQL } from "drizzle-orm";
import { schema } from "../db";
import { getDb } from "../lib/dbContext";
import { getEffectiveFormAnswers } from "./effectiveFormAnswers";

export function pefContextSourceSql(conditions: SQL[], limit: number, offset: number) {
  return sql`select form_responses.*,p.pregnancy_id context_pregnancy_id,p.woman_id context_woman_id,p.enrollment_date context_enrollment_date,p.pregnancy_status context_pregnancy_status
    from form_responses join pregnancies p on
      (exists (select 1 from domain_events enrollment
          where enrollment.form_response_id=form_responses.form_response_id
            and enrollment.event_type='pregnancy_enrolled' and enrollment.apply_status='applied'
            and enrollment.subject_type='pregnancy' and enrollment.subject_id=p.pregnancy_id
            and enrollment.household_id=p.household_id and enrollment.site_id=p.site_id
            and enrollment.locality_code=p.locality_code)
        or ((p.pregnancy_id=form_responses.subject_id or p.pregnancy_id=form_responses.answers_json->>'pef_pregnancy_id')
          and not exists (select 1 from domain_events binding
            where binding.form_response_id=form_responses.form_response_id
              and binding.event_type='pregnancy_enrolled' and binding.apply_status='applied'
              and binding.subject_type='pregnancy'
              and binding.household_id=form_responses.household_id and binding.site_id=form_responses.site_id
              and binding.locality_code=form_responses.locality_code)))
      and p.household_id=form_responses.household_id and p.site_id=form_responses.site_id and p.locality_code=form_responses.locality_code
    where ${and(...conditions)} and form_responses.form_code='PEF'
      and coalesce(form_responses.response_status,'primary')='primary'
      and form_responses.subject_id in (p.pregnancy_id,p.woman_id,p.household_member_id)
    order by form_responses.form_response_id limit ${limit} offset ${offset}`;
}

export function uploadedImageIds(value:any):Set<string> {
  if(value?.attachment_id) return new Set([value.attachment_id]);
  const reports=value?.reports;
  return new Set((Array.isArray(reports)?reports:[]).flatMap((report:any)=>(Array.isArray(report?.images)?report.images:[report]).map((image:any)=>image?.attachment_id).filter((id:any)=>typeof id==='string')));
}

export function pefUploadedImageIds(answers:any):Set<string> { return uploadedImageIds(answers?.pef_ultrasound_reports); }
export async function buildPefUltrasoundContext(rows:any[]) {
  return Promise.all(rows.map(async row=>{
    const effectiveAnswers=await getEffectiveFormAnswers(row);
    const pefPregnancyId=typeof effectiveAnswers.pef_pregnancy_id === 'string' ? effectiveAnswers.pef_pregnancy_id : null;
    const ids=pefUploadedImageIds(effectiveAnswers);
    const attachments=await getDb().select().from(schema.formAttachments).where(and(
      eq(schema.formAttachments.form_response_id,row.form_response_id),eq(schema.formAttachments.form_code,'PEF'),
      eq(schema.formAttachments.question_name,'pef_ultrasound_reports'),eq(schema.formAttachments.household_id,row.household_id),
      eq(schema.formAttachments.woman_id,row.context_woman_id),eq(schema.formAttachments.uploaded_by_user_id,row.submitted_by_user_id)));
    const images=attachments.filter(image=>ids.has(image.attachment_id)).map(image=>({attachment_id:image.attachment_id,
      report_sequence:image.report_sequence,image_sequence:image.image_sequence,ultrasound_date:image.ultrasound_date,mime_type:image.mime_type,
      content_path:`/sync/pef-ultrasound-images/${encodeURIComponent(image.attachment_id)}`}));
    const reviews=await getDb().execute(sql`select f.*,r.attachment_id reviewed_attachment_id,a.question_name reviewed_question_name from ultrasound_image_reviews r
      join form_responses f on f.form_response_id=r.form_response_id
      join form_attachments a on a.attachment_id=r.attachment_id and a.form_response_id=f.form_response_id
      where coalesce(f.response_status,'primary')='primary' and f.household_id=${row.household_id}
        and f.site_id=${row.site_id} and f.locality_code=${row.locality_code}
        and a.woman_id=${row.context_woman_id} and a.household_id=f.household_id and a.form_code=f.form_code
        and a.uploaded_by_user_id=f.submitted_by_user_id
        and ((f.form_code='PEF' and a.question_name='pef_ultrasound_reports')
          or (f.form_code='PFF' and a.question_name in ('pff_first_ultrasound_report_image','pff_additional_ultrasound_reports'))
          or (f.form_code='UF' and a.question_name='uf_ultrasound_reports'))
        and (f.subject_id=${row.context_pregnancy_id} or f.answers_json->>(lower(f.form_code)||'_pregnancy_id')=${row.context_pregnancy_id}
          or f.answers_json->>(lower(f.form_code)||'_pregnancy_id')=${pefPregnancyId})
      order by r.marked_at desc`);
    let datingAttachmentId:string|null=null;
    for(const review of reviews.rows as any[]) {
      const effective=await getEffectiveFormAnswers(review);
      const value=effective[review.reviewed_question_name];
      const imageIds=uploadedImageIds(value);
      if(imageIds.has(review.reviewed_attachment_id)) { datingAttachmentId=review.reviewed_attachment_id; break; }
    }
    return {form_response_id:row.form_response_id,household_id:row.household_id,woman_id:row.context_woman_id,pregnancy_id:row.context_pregnancy_id,
      pef_pregnancy_id:pefPregnancyId,
      images,dating_attachment_id:datingAttachmentId,dating_ultrasound_marked:!!datingAttachmentId};
  }));
}
