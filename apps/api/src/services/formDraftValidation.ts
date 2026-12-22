import {getAllFormMetadata, getPreparedFormJson} from "../lib/formCatalog";
import {isUploadOnlyUuf,legacyUltrasoundDefinition} from "../lib/ultrasoundFormVariant";
import {bhqCorrectionLockedFields, getBhqCorrectionDefinition, validateBhqDraftCorrectionAnswers} from "./bhqFormCorrection";
import {validateCorrectionValue} from "./clinicalFormCorrectionValidation";

type Answers=Record<string,any>;
type Question=Record<string,any>;
const copy=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
const same=(a:unknown,b:unknown)=>JSON.stringify(a??null)===JSON.stringify(b??null);
export const draftLanguageOptions=[{code:"default",label:"English"},{code:"hi",label:"Hindi"},{code:"kn",label:"Kannada"},{code:"mr",label:"Marathi"},{code:"ta",label:"Tamil"},{code:"te",label:"Telugu"}];
const languageCodes:Record<string,number>={default:7,hi:1,kn:2,mr:3,ta:4,te:5};
export const draftLanguageField=(code:string)=>code==="HHQ"?"hhq_language_questionnaire":code==="WQ"?"wq_language_questionnaire":null;
export function draftLocale(code:string,answers:Answers,state:Answers) {
  const locale=state?.locale==="en"?"default":state?.locale;
  if(Object.hasOwn(languageCodes,locale))return locale as string;
  const field=draftLanguageField(code);
  return Object.keys(languageCodes).find(key=>field&&languageCodes[key]===Number(answers?.[field]))||"default";
}
const sourceFields:Record<string,string[]>={
 WQ:["wq_enter_structure_id_woman","wq_household_head_name","wq_village_study_site","wq_visit_no","wq_name_woman","wq_age_last_birthday","wq_01_respondent_s_backgr_in_what_month_and_year_were_you_born"],
 HRF:["hrf_household_id","hrf_household_head_name"],
 PEF:["pef_woman_hh_member_id","pef_pregnancy_id","pef_woman_name","pef_husband_name","pef_household_head_name","pef_current_address"],
 PFF:["pff_pregnancy_id","pff_woman_name","pff_husband_name","pff_last_contact_date","pff_current_address","pff_ultrasound_form_already_been_filled","pff_height_cm_automatically_filled_woman_s_questionnaire"],
 PSF:["psf_household_id","psf_woman_line_number","psf_woman_id","psf_woman_name","psf_husband_name","psf_current_address"],
 POF:["pof_woman_name","pof_woman_hh_member_id"], BAF:["baf_woman_name"],NFF:["nff_child_name","nff_child_id"],CDF:["cdf_child_name"],
};
const attachment=(q:Question)=>q.type==="file"||/(?:image|ultrasound_reports|upload)/.test(q.renderAs||"")||/(?:_image|_attachment)$/.test(q.name||"");
function flatten(q:Question):Question[]{return [q,...["pages","elements","templateElements","items"].flatMap(key=>(q[key]||[]).flatMap(flatten))];}
export function draftFormCodes(){return getAllFormMetadata().map(form=>form.form_code);}
export function formDraftDefinition(code:string,answers?:Answers):Question {
 const source=code==="HHQ"?getBhqCorrectionDefinition():code==="UF"&&!isUploadOnlyUuf(answers)?legacyUltrasoundDefinition:getPreparedFormJson(code);
 if(!source||!draftFormCodes().includes(code))throw new Error("The draft questionnaire definition is unavailable");
 const definition=copy(source),language=draftLanguageField(code);
 for(const q of flatten(definition)){
   if(q.name===language){q.visible=true;q.readOnly=false;delete q.visibleIf;}
   else if((sourceFields[code]||[]).includes(q.name)||/(?:_id|_line_number|_line_no|_registry_uid)$/.test(q.name||"")||attachment(q))q.readOnly=true;
 }
 return definition;
}
export function formDraftLockedFields(code:string,definition=formDraftDefinition(code)){
 return [...new Set([...(code==="HHQ"?bhqCorrectionLockedFields:sourceFields[code]||[]),...flatten(definition).filter(q=>q.readOnly||q.type==="expression"||q.type==="html"||attachment(q)).map(q=>q.name).filter(Boolean)])];
}
export function validateFormDraftAnswers(code:string,original:Answers,submitted:Answers,householdId:string){
 if(code==="HHQ")return validateBhqDraftCorrectionAnswers(original,submitted,householdId);
 if(!submitted||typeof submitted!=="object"||Array.isArray(submitted)||JSON.stringify(submitted).length>500000)throw new Error("Provide valid corrected draft answers");
 const definition=formDraftDefinition(code,original),next=copy(submitted),locked=new Set(formDraftLockedFields(code,definition));
 const scopedNames=(container:Question):string[]=>[...(container.pages||[]),...(container.elements||[]),...(container.templateElements||[])].flatMap((q:Question)=>[...(q.name?[q.name]:[]),...(q.type==="paneldynamic"?[]:scopedNames(q))]);
 function walk(container:Question,before:Answers,after:Answers,known=new Set(scopedNames(container))){
   const entries:Question[]=container.pages||container.elements||container.templateElements||[];
   // Pages and static panels share the root answer object.
   for(const key of Object.keys({...before,...after}))if(!same(before[key],after[key])&&!known.has(key))throw new Error(`${key}: unsupported or read-only saved value`);
   for(const q of entries){
     if(q.pages||q.elements){walk(q,before,after,known);continue;}
     const changed=!same(before[q.name],after[q.name]);
     if(changed&&(locked.has(q.name)||q.readOnly||q.type==="html"||q.type==="expression"||attachment(q)))throw new Error(`${q.name}: recorded identity, derived value or attachment is read-only`);
     if(q.type==="paneldynamic"){
       const oldRows=before[q.name]||[],rows=after[q.name]||[];
       if(!Array.isArray(rows)||!Array.isArray(oldRows)||rows.length!==oldRows.length||rows.length>200)throw new Error(`${q.name}: keep the existing repeated rows and order`);
       for(let i=0;i<rows.length;i++){
         if(!rows[i]||typeof rows[i]!=="object"||Array.isArray(rows[i]))throw new Error(`${q.name}: invalid repeated row`);
         for(const name of Object.keys({...oldRows[i],...rows[i]}))if(/(?:_id|_line_number|_line_no|_registry_uid)$|^pregnancy_.*(?:group|birth)_index$/.test(name)&&!same(oldRows[i][name],rows[i][name]))throw new Error(`${name}: repeated participant identity is read-only`);
         walk({templateElements:q.templateElements||[]},oldRows[i],rows[i]);
       }
     }else if(changed){
       const editable=copy(q);for(const item of flatten(editable)){item.isRequired=false;delete item.requiredIf;}
       validateCorrectionValue(editable,after[q.name],next);
     }
   }
 }
 walk(definition,original,next);return next;
}
export function correctedDraftLanguage(code:string,before:Answers,next:Answers,state:Answers,requested?:string){
 const field=draftLanguageField(code),changed=field&&!same(before[field],next[field]);
 const fromAnswer=changed?Object.keys(languageCodes).find(key=>languageCodes[key]===Number(next[field!])):undefined;
 if(changed&&!fromAnswer)throw new Error("Choose a supported questionnaire language");
 const locale=requested??fromAnswer??draftLocale(code,before,state);
 if(!Object.hasOwn(languageCodes,locale))throw new Error("Choose a supported questionnaire language");
 if(requested&&changed&&fromAnswer!==requested)throw new Error("Questionnaire language and selected language must agree");
 if(field&&(requested||changed))next[field]=languageCodes[locale];
 return locale;
}
