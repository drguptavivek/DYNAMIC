import { getDb } from "../tasks/taskSchema.js";
import { getAssignedHouseholdIds } from "../sync/householdAssignmentScope.js";
import {selectPregnantWomen} from "../../lib/pregnantWomen.js";
export {contextualUufEntry} from "../../lib/pregnantWomen.js";
export function listPregnantWomen(user) {
 const db=getDb();let rows=[];try{const cache=JSON.parse(db.getFirstSync("SELECT value FROM sync_meta WHERE key = ?",['pregnant_women'])?.value||'null'); rows=cache&&String(cache.user_id)===String(user?.user_id||user?.id)?cache.rows:[];}catch{}
 return selectPregnantWomen({rows,responses:db.getAllSync('SELECT * FROM form_responses'),pregnancies:db.getAllSync('SELECT * FROM pregnancies'),userId:user?.user_id||user?.id,siteId:user?.site_id,householdIds:getAssignedHouseholdIds(db)});
}
