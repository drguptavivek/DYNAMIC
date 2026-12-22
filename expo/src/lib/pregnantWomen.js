export function selectPregnantWomen({ rows=[], responses=[], pregnancies=[], userId, siteId, householdIds=null, localities=[] }) {
 if(!userId)return [];
 const byId=new Map(rows.filter(row=>row.enrolled_by_user_id==null||String(row.enrolled_by_user_id)===String(userId)).map(row=>[row.pregnancy_id,{...row}]));
 const answers=row=>{try{return typeof row.answers_json==="string"?JSON.parse(row.answers_json):row.answers_json||{};}catch{return {};}};
 const accepted=responses.filter(r=>!["held","rejected","duplicate","superseded","invalid_rejected","held_for_review"].includes(r.server_response_status));
 for(const response of accepted.filter(r=>r.form_code==="PEF"&&String(r.user_id)===String(userId)&&["pending","upload_error"].includes(r.sync_status))) {
  const a=answers(response), pregnancy=pregnancies.find(p=>p.pregnancy_id===a.pef_pregnancy_id);
  if(!pregnancy||!pregnancy.enrollment_date||!["active","enrolled"].includes(pregnancy.pregnancy_status)||Number(a.pef_on_spot_upt_result)===2)continue;
  byId.set(pregnancy.pregnancy_id,{...pregnancy,enrolled_by_user_id:userId,woman_name:a.pef_woman_name,enrollment_date:pregnancy.enrollment_date,pef_form_response_id:response.id,has_ultrasound_images:false});
 }
 const imageValue=v=>!!v?.attachment_id||(v?.reports||[]).some(r=>!!r.attachment_id||(r.images||[]).some(i=>!!i.attachment_id));
 return [...byId.values()].filter(row=>Number(row.site_id)===Number(siteId)&&(householdIds===null||householdIds.includes(row.household_id))&&(!localities.length||localities.map(String).includes(String(row.locality_code)))).filter(row=>!pregnancies.some(p=>p.pregnancy_id===row.pregnancy_id&&!['active','enrolled'].includes(p.pregnancy_status))).map(row=>({...row,has_ultrasound_images:row.has_ultrasound_images||accepted.some(r=>{if(!["pending","upload_error"].includes(r.sync_status))return false;const a=answers(r);return (r.subject_id===row.pregnancy_id||a[`${r.form_code.toLowerCase()}_pregnancy_id`]===row.pregnancy_id)&&['PEF','PFF','UF'].includes(r.form_code)&&['pef_ultrasound_reports','pff_first_ultrasound_report_image','pff_additional_ultrasound_reports','uf_ultrasound_reports'].some(k=>imageValue(a[k]));})}));
}
export function contextualUufEntry(row) {return {contextual_action:'uuf_upload',generation_source:'contextual_action',source_form_response_id:row.pef_form_response_id,task_type:'UF',subject_type:'pregnancy',subject_id:row.pregnancy_id,pregnancy_id:row.pregnancy_id,woman_id:row.woman_id,household_id:row.household_id,site_id:row.site_id,locality_code:row.locality_code,assigned_locality_code:row.locality_code};}

export function resolveContextualUufCorrection(response,user,rows=[]) {
 const userId=user?.user_id||user?.id;
 if(!response||response.form_code!=='UF'||response.task_id||!userId||String(response.user_id)!==String(userId))return null;
 let answers;try{answers=typeof response.answers_json==='string'?JSON.parse(response.answers_json):response.answers_json||{};}catch{return null;}
 const row=rows.find(row=>row.pregnancy_id===response.subject_id&&row.pregnancy_id===answers.uf_pregnancy_id&&row.household_id===response.household_id&&Number(row.site_id)===Number(user.site_id));
 return row?contextualUufEntry(row):null;
}
