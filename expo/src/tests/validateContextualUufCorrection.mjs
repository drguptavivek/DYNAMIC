import assert from 'node:assert/strict';
import {resolveContextualUufCorrection} from '../lib/pregnantWomen.js';
const user={user_id:'owner',site_id:1};const row={pregnancy_id:'preg',household_id:'hh',site_id:1,woman_id:'w',has_ultrasound_images:true};
const response={id:'uf1',form_code:'UF',task_id:null,user_id:'owner',subject_id:'preg',household_id:'hh',answers_json:{uf_pregnancy_id:'preg',uf_upload_only:true}};
const result=resolveContextualUufCorrection(response,user,[row]);assert.ok(result);assert.equal(result.id,undefined);assert.equal(result.subject_id,'preg');
for(const change of [{user_id:'other'},{task_id:'legacy-task'},{household_id:'other'},{subject_id:'other'},{form_code:'PEF'},{answers_json:{uf_pregnancy_id:'other'}}])assert.equal(resolveContextualUufCorrection({...response,...change},user,[row]),null);
assert.equal(resolveContextualUufCorrection(response,user,[]),null);assert.equal(resolveContextualUufCorrection(response,{...user,site_id:2},[row]),null);
console.log('Taskless UUF correction reconstructs only owned scoped pregnancy context, even when upload button is hidden');
