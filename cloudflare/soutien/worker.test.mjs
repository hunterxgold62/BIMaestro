import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import worker from './worker.mjs'

test('Seuls les pseudos expressément autorisés sont rendus publics', async () => {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
  const env = {
    KOFI_TOKEN:'test-token',
    DB:{prepare(sql) {
      const stmt = sqlite.prepare(sql)
      return {bind:(...args)=>({run:()=>stmt.run(...args)}),all:()=>({results:stmt.all()})}
    }}
  }
  const msg = 'J’autorise BIMaestro à afficher mon pseudo : '
  const post = overrides => worker.fetch(new Request('https://example.test/api/kofi',{
    method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',
      'Content-Length':String(Buffer.byteLength(payload(overrides)))},body:payload(overrides)
  }),env)
  function payload(overrides) {
    return new URLSearchParams({data:JSON.stringify({verification_token:env.KOFI_TOKEN,
      type:'Donation',is_public:true,message:msg+'Léa_BIM',email:'private@example.test',
      amount:'30',from_name:'Identité non publique',...overrides})}).toString()
  }
  const list = async () => (await worker.fetch(new Request('https://example.test/api/soutiens'),env)).json()
  assert.equal((await post({verification_token:'x'})).status,403)
  for(const payload of [{is_public:false},{is_public:'true'},{message:null},{message:'Merci !'},
    {type:'Shop Order'},{message:msg+'<script>'},{message:msg+'a@b.fr'},{message:msg+'a'.repeat(25)}]) {
    assert.equal((await post(payload)).status,200)
  }
  assert.deepEqual(await list(),{aliases:[]})
  await post({})
  await post({})
  await post({type:'Subscription',message:msg+'LÉA_BIM'})
  await post({type:'Subscription',message:msg+'Alex'})
  assert.deepEqual(await list(),{aliases:['Alex','Léa_BIM']})
  sqlite.exec("UPDATE credits SET visible=0 WHERE alias='Alex'")
  await post({message:msg+'Alex'})
  assert.deepEqual(await list(),{aliases:['Léa_BIM']})
  sqlite.close()
})
