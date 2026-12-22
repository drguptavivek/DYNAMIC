import assert from 'node:assert/strict';
import {selectPregnantWomen} from '../lib/pregnantWomen.js';
const row={pregnancy_id:'p',woman_id:'w',household_id:'1-01-A-01',site_id:1,locality_code:'01',enrolled_by_user_id:'owner',has_ultrasound_images:false};
const input={rows:[row],userId:'owner',siteId:1,householdIds:[row.household_id]};
const image={form_code:'PEF',subject_id:'p',sync_status:'synced',answers_json:{pef_ultrasound_reports:{reports:[{images:[{attachment_id:'stale'}]}]}}};
assert.equal(selectPregnantWomen({...input,responses:[image]})[0].has_ultrasound_images,false);
for(const sync_status of ['pending','upload_error'])assert.equal(selectPregnantWomen({...input,responses:[{...image,form_code:'UF',sync_status,answers_json:{uf_ultrasound_reports:image.answers_json.pef_ultrasound_reports}}]})[0].has_ultrasound_images,true);
assert.equal(selectPregnantWomen({...input,rows:[{...row,enrolled_by_user_id:'other'}]}).length,0);
assert.equal(selectPregnantWomen({...input,userId:null}).length,0);
assert.equal(selectPregnantWomen({...input,localities:['02']}).length,0);
const pef={form_code:'PEF',user_id:'owner',sync_status:'pending',answers_json:{pef_pregnancy_id:'p',pef_woman_name:'Name'}};
const own=selectPregnantWomen({...input,rows:[],responses:[pef],pregnancies:[{...row,pregnancy_status:'enrolled',enrollment_date:'2026-12-19'}]});assert.equal(own[0].enrolled_by_user_id,'owner');
console.log('Authoritative snapshot ignores stale synced images and foreign enrollee rows; local pending uploads and locality scope preserved');

for(const server_response_status of ['invalid_rejected','held_for_review']) {
 const rejected={...pef,server_response_status};
 assert.equal(selectPregnantWomen({...input,rows:[],responses:[rejected],pregnancies:[{...row,pregnancy_status:'enrolled',enrollment_date:'2026-12-19'}]}).length,0);
 assert.equal(selectPregnantWomen({...input,responses:[{...image,sync_status:'pending',server_response_status}]})[0].has_ultrasound_images,false);
}
console.log('Rejected/held server classification excludes local enrollments and image suppression');
