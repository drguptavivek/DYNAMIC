import assert from "node:assert/strict";
import { selectPffUltrasoundContext } from "../lib/pffUltrasoundEvidence.js";
const rows = [{pregnancy_id:"p", form_response_id:"r", images:[{attachment_id:"a"},{attachment_id:"b"}], dating_attachment_id:null}, {pregnancy_id:"other", images:[{attachment_id:"c"}], dating_ultrasound_marked:true}];
assert.equal(selectPffUltrasoundContext(rows,"p").images.length,2);
assert.equal(selectPffUltrasoundContext(rows,"p").marked,false);
assert.equal(selectPffUltrasoundContext(rows,"absent").images.length,0);
assert.equal(selectPffUltrasoundContext([{...rows[0],dating_attachment_id:"a"}],"p").marked,true);
assert.equal(selectPffUltrasoundContext([{...rows[0],dating_attachment_id:"unrelated"}],"p").marked,false);
assert.equal(selectPffUltrasoundContext([{...rows[0],dating_ultrasound_marked:true}],"p").marked,true);
const canonical = {...rows[0],pregnancy_id:"pregnancy:w:accepted-wq",pef_pregnancy_id:"p"};
assert.equal(selectPffUltrasoundContext([canonical],"p").images.length,2);
assert.equal(selectPffUltrasoundContext([canonical],canonical.pregnancy_id).images.length,2);
assert.equal(selectPffUltrasoundContext([canonical],"other-pregnancy").images.length,0);
assert.equal(selectPffUltrasoundContext([canonical],undefined).images.length,0);
console.log("PFF PEF image context, pregnancy isolation and dating status passed");

import { DatabaseSync } from "node:sqlite";
import { stubOfflineDatabase } from "./helpers/stubOfflineDatabase.mjs";
const sqlite = new DatabaseSync(":memory:");
const db = { getFirstSync:(s,p=[])=>sqlite.prepare(s).get(...p), getAllSync:(s,p=[])=>sqlite.prepare(s).all(...p), runSync:(s,p=[])=>sqlite.prepare(s).run(...p) };
const require = stubOfflineDatabase(db,import.meta.url);
require("../modules/tasks/taskSchema.js").initTaskDb();
const { getPffUltrasoundContext } = require("../modules/questionnaires/pffUltrasoundContext.js");
db.runSync("INSERT INTO sync_meta(key,value) VALUES(?,?)",["pef_ultrasound_context",JSON.stringify(rows)]);
db.runSync("INSERT INTO form_attachments(attachment_id,form_response_id,form_code,question_name,household_id,woman_id,report_sequence,display_name,local_uri,mime_type,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",["a","r","PEF","pef_ultrasound_reports","h","w",1,"image","file:///own.jpg","image/jpeg","now","now"]);
assert.equal(getPffUltrasoundContext("p").images[0].local_uri,"file:///own.jpg");
assert.equal(getPffUltrasoundContext("absent").images.length,0);
console.log("Actual cached context hydrates offline local images and excludes another pregnancy");

const { Model } = require("survey-core");
const { attachPffUltrasoundContext } = require("../modules/questionnaires/pffUltrasoundContext.js");
const model = new Model({elements:[{type:"text",name:"pff_pregnancy_id"}, ...["pff_ultrasound_form_already_been_filled","pff_any_time_during_pregnancy_ultrasound_test","pff_first_ultrasound_report"].map(name=>({type:"radiogroup",name,choices:[1,2]}))]});
model.data = {pff_pregnancy_id:"p"}; attachPffUltrasoundContext(model);
assert.equal(model.getValue("pff_ultrasound_form_already_been_filled"),2);
assert.equal(model.getValue("pff_any_time_during_pregnancy_ultrasound_test"),1);
assert.equal(model.getValue("pff_first_ultrasound_report"),1);
model.data = {pff_pregnancy_id:"p",pff_ultrasound_form_already_been_filled:1,pff_first_ultrasound_report:2};
model.refreshPffUltrasoundContext();
assert.equal(model.getValue("pff_ultrasound_form_already_been_filled"),2);
assert.equal(model.getValue("pff_first_ultrasound_report"),1);
db.runSync("UPDATE sync_meta SET value=? WHERE key=?",[JSON.stringify([{...rows[0],dating_ultrasound_marked:true}]),"pef_ultrasound_context"]);
model.refreshPffUltrasoundContext();
assert.equal(model.getValue("pff_ultrasound_form_already_been_filled"),1);
model.setValue("pff_pregnancy_id","missing");
model.setValue("pff_pregnancy_id","p");
assert.equal(model.getValue("pff_ultrasound_form_already_been_filled"),1);
model.setValue("pff_pregnancy_id","missing");
assert.equal(model.getValue("pff_ultrasound_form_already_been_filled"),2);
assert.equal(model.getQuestionByName("pff_first_ultrasound_report").readOnly,false);
console.log("Actual model derives Q11 scientist status and Q12/Q13 uploads across draft hydration");

db.runSync("UPDATE sync_meta SET value='[]' WHERE key='pef_ultrasound_context'");
db.runSync("INSERT INTO form_responses(id,form_code,form_version,household_id,subject_id,answers_json,submitted_at,sync_status) VALUES(?,?,?,?,?,?,?,?)",["local-pef","PEF","v1","h","p",JSON.stringify({pef_pregnancy_id:"p",pef_ultrasound_reports:{reports:[{images:[{attachment_id:"a"}]}]}}),"now","synced"]);
assert.equal(getPffUltrasoundContext("p").images.length,0);
db.runSync("UPDATE form_responses SET sync_status='pending' WHERE id='local-pef'");
assert.equal(getPffUltrasoundContext("p").images.length,1);
console.log("Authoritative empty snapshot rejects stale synced PEF; pending offline PEF preserved");
db.runSync("UPDATE form_responses SET sync_status='synced' WHERE id='local-pef'");
db.runSync("UPDATE sync_meta SET value=? WHERE key=?",[JSON.stringify([canonical]),"pef_ultrasound_context"]);
assert.equal(getPffUltrasoundContext("p").images[0].local_uri,"file:///own.jpg");
model.setValue("pff_pregnancy_id","p");model.refreshPffUltrasoundContext();
assert.equal(model.getVariable("pff_has_pef_images"),true);
console.log("Synced canonical pregnancy preserves PEF images for the saved display ID without reviving stale evidence");

const enrollments = sqlite.prepare("INSERT INTO form_responses (id,form_code,form_version,household_id,subject_id,answers_json,submitted_at,sync_status) VALUES(?,?,?,?,?,?,?,?)");
for (let i = 0; i < 50; i++) {
  enrollments.run(`queued-${i}`, i % 2 ? "HHQ" : "PEF", "1", "h", `p-${i}`,
    JSON.stringify({ pef_pregnancy_id: `p-${i}`, notes: "x".repeat(32768) }), "now", "pending");
}
let loaded = 0;
const read = db.getAllSync;
db.getAllSync = (sql, args) => {
  const result = read(sql, args);
  if (/FROM form_responses/i.test(sql)) loaded += result.length;
  return result;
};
for (let i = 0; i < 50; i++) getPffUltrasoundContext(`p-${i}`);
assert.equal(loaded, 25, "each interview fetches only its own pending PEF");
assert.equal(db.getFirstSync("SELECT count(*) n FROM form_responses WHERE sync_status='pending'").n, 50);
sqlite.close();
