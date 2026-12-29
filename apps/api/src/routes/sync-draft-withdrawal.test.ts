import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { db, schema } from "../db";
import router from "./sync";

test("sync returns correction archives and cannot revive them with a newer offline clock or replacement draft ID", async () => {
  const original = {select:db.select,transaction:db.transaction,execute:db.execute,update:db.update,insert:db.insert,delete:db.delete};
  const now = new Date("2026-12-03T09:00Z"), household = "2-11-0046-01";
  const task:any = {task_id:"pef",household_id:household,site_id:2,locality_code:"11",form_code:"PEF",subject_id:"woman",status:"superseded",closed_reason:"member_workflow_correction",closed_at:now,superseded_by_event_id:"event"};
  const draft:any = {draft_id:"server-draft",context_key:"worker|PEF|v1|pef|woman|woman",form_code:"PEF",form_version:"v1",task_id:"pef",subject_type:"woman",subject_id:"woman",household_id:household,site_id:2,locality_code:"11",user_id:"worker",device_id:"device",draft_status:"superseded",json_payload:{recorded:"preserved"},completion_state:{admin_workflow_withdrawal:{correction_event_id:"audit",withdrawn_at:now.toISOString()}},client_created_at:now,client_updated_at:now,server_updated_at:now};
  let stored:any = draft, writes:any[] = [], pullSql:any;
  const dialect = new PgDialect();
  (db as any).select = () => ({from:(table:unknown)=>({where:(condition:any)=>{
    const rows = table===schema.devices ? [{device_id:"device",user_id:"worker",authorized:true}] : table===schema.followUpTasks ? [task] : stored ? [stored] : [];
    if(table===schema.questionnaireDrafts) pullSql = dialect.sqlToQuery(condition);
    const result:any = Promise.resolve(rows); result.limit=()=>Promise.resolve(rows); result.for=()=>Promise.resolve(rows); return result;
  }})});
  (db as any).execute = async()=>[];
  (db as any).transaction = async(fn:any)=>fn(db);
  (db as any).update = ()=>({set:(values:any)=>({where:async()=>{writes.push(values);stored={...stored,...values};}})});
  (db as any).insert = ()=>({values:async(values:any)=>{writes.push(values);stored=values;}});
  (db as any).delete = ()=>({where:async()=>{writes.push("deleted");stored=null;}});
  const call = async(method:"get"|"post",body:any={})=>{
    const route = (router as any).stack.find((layer:any)=>layer.route?.path==="/drafts" && layer.route.methods[method]).route;
    let status=200,result:any;
    const res:any = {status:(n:number)=>{status=n;return res;},json:(value:any)=>{result=value;return res;}};
    await route.stack.at(-1).handle({get:()=>undefined,user:{sub:"worker",role:"central_admin",site_id:2},query:{device_id:"device"},body:{device_id:"device",...body}},res);
    assert.equal(status,200);return result.data;
  };
  try {
    const pulled=await call("get");assert.equal(pulled.drafts[0].draft_status,"superseded");assert.ok(pulled.drafts[0].completion_state.admin_workflow_withdrawal);
    assert.match(pullSql.sql,/admin_workflow_withdrawal/);assert.ok(pullSql.params.includes("worker"));
    const incoming={...draft,draft_id:"replacement",draft_status:"active",created_at:now.toISOString(),updated_at:"2099-01-01T00:00Z",json_payload:{recorded:"offline change"},completion_state:{}};
    const backup=await call("post",{drafts:[incoming]});assert.deepEqual(backup.errors,[]);assert.equal(backup.synced,1);assert.equal(writes.length,0);assert.deepEqual(stored.json_payload,{recorded:"preserved"});
    stored=null;
    const late=await call("post",{drafts:[incoming]});assert.deepEqual(late.errors,[]);assert.equal(stored.draft_status,"superseded");assert.ok(stored.completion_state.admin_workflow_withdrawal);assert.deepEqual(stored.json_payload,incoming.json_payload);
    stored=null;writes=[];task.status="planned";task.closed_reason=null;
    await call("post",{drafts:[{...incoming,completion_state:{admin_workflow_withdrawal:{correction_event_id:"forged",withdrawn_at:now.toISOString()}}}]});
    assert.equal(stored.draft_status,"active");assert.equal(stored.completion_state.admin_workflow_withdrawal,undefined);
    task.status="cancelled";task.closed_reason="psf_tracking_stopped:menopause";writes=[];
    const stopped=await call("post",{drafts:[incoming]});
    assert.deepEqual(stopped.errors,[]);assert.equal(stopped.synced,1);assert.equal(stored,null);
    assert.deepEqual(writes,["deleted"],"late backup deletes active stopped draft without replacement/superseded writes");
    writes=[];
    await call("post",{drafts:[incoming]});
    assert.equal(stored,null,"new draft ID cannot recreate stopped work after removal");
    assert.deepEqual(writes,["deleted"]);
  } finally {Object.assign(db,original);}
});
