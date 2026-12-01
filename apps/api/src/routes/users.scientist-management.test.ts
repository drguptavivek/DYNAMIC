import assert from "node:assert/strict";
import test from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { db, schema } from "../db";
import router from "./users";

test("scientists reset only own-site subordinate accounts and recheck their current role/site", async () => {
  const original = { select: db.select, update: db.update };
  const dialect = new PgDialect();
  let actor: any = { user_id: "scientist", role: "site_research_scientist", site_id: 2, active: true };
  let target: any = { user_id: "target", role: "site_data_manager", site_id: 2, active: true };
  const writes: any[] = [];
  (db as any).select = () => ({ from(table: unknown) {
    const chain: any = { where(condition: any) {
      const compiled = dialect.sqlToQuery(condition);
      const values = table === schema.users ? [actor,target].filter(row => row.user_id === compiled.params[0]) :
        table === schema.refreshTokenSessions ? [] : assert.fail("Unexpected table read");
      return Object.assign(Promise.resolve(values), { limit: async () => values.slice(0,1) });
    } }; return chain;
  } });
  (db as any).update = (table: unknown) => ({ set(values: any) { return { where: async (condition: any) => {
    assert.equal(table,schema.users,"Security reset cannot mutate study records or assignments");
    assert.deepEqual(dialect.sqlToQuery(condition).params,[target.user_id]);
    writes.push(values);
  } }; } });
  const handler=(router as any).stack.find((layer:any)=>layer.route?.path==="/:id/security-reset").route.stack.at(-1).handle;
  async function reset(role="site_research_scientist",site_id:number|null=2,sub="scientist") {
    let status=0,body:any;
    await handler({user:{sub,role,site_id},params:{id:target.user_id},body:{}},{status(code:number){status=code;return this;},json(value:any){body=value;}});
    return {status,body};
  }
  try {
    for(const role of ["site_data_manager","field_supervisor","field_worker"]){
      target.role=role;
      assert.equal((await reset()).status,200);
      assert.equal(writes.at(-1).failed_login_attempts,0);
      assert.equal(writes.at(-1).totp_enabled,false);
      assert.equal(writes.at(-1).totp_secret,null);
    }
    const count=writes.length;
    target.role="site_data_manager";target.site_id=4;
    assert.equal((await reset()).status,403);
    target.site_id=null;assert.equal((await reset()).status,403);
    target.site_id=2;assert.equal((await reset("site_research_scientist",null)).status,403);
    assert.equal((await reset("site_research_scientist",2,"target")).status,403,"Self-reset stays CLI-only");
    for(const role of ["site_research_scientist","site_investigator","central_data_manager","central_admin"]){target.role=role;assert.equal((await reset()).status,403);}
    target.role="site_data_manager";
    for(const changed of [{active:false},{role:"field_worker"},{site_id:4},{site_id:null}]) {
      const before={...actor};Object.assign(actor,changed);
      assert.equal((await reset()).status,403,"Fresh actor state overrides stale JWT permissions");actor=before;
    }
    assert.equal((await reset("site_data_manager",2,"manager")).status,403,"Site manager cannot reset another site manager");
    assert.equal(writes.length,count,"Every denied request leaves users unchanged");
    target.role="field_worker";
    assert.equal((await reset("site_data_manager",2,"manager")).status,200,"Existing site manager worker reset remains available");
  } finally {Object.assign(db,original);}
});
