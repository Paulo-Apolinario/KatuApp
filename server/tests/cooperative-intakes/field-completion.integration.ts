import {Prisma} from '@prisma/client';
import {relations} from '../../src/modules/analytics/participation.service';
import {participationQuery,civilDay} from '../../src/modules/analytics/participation.schemas';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../src/lib/prisma';

export async function fieldCompletionTests(app:any){
  const token=(who='a')=>app.jwt.sign({sub:who,role:who==='cat'?'COLLECTOR':'COOPERATIVE',authVersion:0});
  const call=async(method:string,url:string,body?:any,status=200,who='a')=>{const r=await app.inject({method,url,payload:body,headers:{authorization:'Bearer '+token(who)}});assert.equal(r.statusCode,status,r.body);return r.json();};
  await prisma.wasteStockItem.create({data:{id:'complete-paper',cooperativeId:'coop-a',name:'Papel de campo',category:'Papel',unit:'KG',defaultUnit:'KG'}});
  await prisma.wasteStockItem.create({data:{id:'complete-oil',cooperativeId:'coop-a',name:'Óleo de campo',category:'Óleo',unit:'LITER',defaultUnit:'LITER'}});
  const base={operationId:randomUUID(),kind:'PICKUP',performedByCooperative:true,processingMode:'COMPLETE',fieldConfirmed:true,generatorId:'gen-a',collectedAt:new Date(Date.now()-30000).toISOString(),origin:{description:'Pesada e separada no campo',team:'Administrador em campo'},fieldMaterials:[{wasteTypeId:'complete-paper',quantity:12.345},{wasteTypeId:'complete-oil',quantity:7.5}]};
  const before=Number((await prisma.generator.findUniqueOrThrow({where:{id:'gen-a'}})).totalKg);
  const c=(await call('POST','/material-intakes',base,201)).collection;
  assert.equal(c.status,'COMPLETED');assert.equal(c.receivedAt,base.collectedAt);assert.equal(c.intakeOrigin.receiptLocation,'FIELD');assert.equal(c.quantityReviewVersion,1);assert(c.completedAt);assert.equal(c.completedByUserId,'a');assert.equal(c.collectorId,null);assert.equal(c.intakeOrigin.completedInField,true);assert.equal(c.intakeOrigin.pendingReason,null);assert.equal(c.intakeOrigin.entrySource,'COOPERATIVE_FIELD_APP');assert.equal(c.intakeOrigin.fieldStockLots.length,2);
  assert.equal(Number((await prisma.generator.findUniqueOrThrow({where:{id:'gen-a'}})).totalKg),Math.round((before+12.345)*1000)/1000);
  const now=new Date(), query=participationQuery.parse({start:civilDay(now),end:civilDay(now)});
  const confirmed=await prisma.$queryRaw<any[]>(Prisma.sql`${relations('coop-a',query,now)} SELECT id FROM confirmed WHERE id=${c.id}`);assert.equal(confirmed.length,1);
  const lots=await prisma.wasteStockLot.findMany({where:{originCollectionId:c.id}});assert.equal(lots.length,2);
  const movements=await prisma.wasteStockMovement.findMany({where:{lotId:{in:lots.map(l=>l.id)}}});assert.equal(movements.length,2);assert(movements.every(m=>m.kind==='FIELD_IN'&&m.actorUserId==='a'&&Number((m.before as any).availableQuantity)===0&&Number((m.after as any).availableQuantity)===Number(m.quantity)));
  assert.equal(Number(lots.find(l=>l.unit==='LITER')?.availableQuantity),7.5);
  assert(lots.every(l=>l.origin==='COOPERATIVE_FIELD_APP'&&l.createdByUserId==='a'&&l.status==='AVAILABLE'));
  const entries=await prisma.collectionWasteEntry.findMany({where:{collectionId:c.id},include:{destinations:{include:{auditEvents:true}}}});
  assert(entries.every(e=>Number(e.remainingQuantity)===0&&e.status==='ADDED_TO_STOCK'&&e.destinations.length===1&&e.destinations[0].auditEvents.length===1));
  assert.equal(await prisma.collectionQuantityReview.count({where:{collectionId:c.id}}),1);
  const replays=await Promise.all([call('POST','/material-intakes',base,201),call('POST','/material-intakes',base,201)]);assert(replays.every(r=>r.collection.id===c.id&&r.collection.collectionMaterials.length===2));assert.equal(await prisma.wasteStockLot.count({where:{originCollectionId:c.id}}),2);
  assert.equal(Number((await prisma.generator.findUniqueOrThrow({where:{id:'gen-a'}})).totalKg),Math.round((before+12.345)*1000)/1000);
  await call('POST','/material-intakes',{...base,fieldMaterials:[{wasteTypeId:'complete-paper',quantity:1}]},409);
  await call('POST','/material-intakes',base,409,'b');await call('POST','/material-intakes',{...base,operationId:randomUUID()},403,'cat');
  for(const changed of [{fieldConfirmed:false},{fieldMaterials:[]},{fieldMaterials:[{wasteTypeId:'complete-paper'}]},{catalogMaterialIds:['complete-oil'],fieldMaterials:[{wasteTypeId:'complete-paper',quantity:1}]},{performedByCooperative:false},{fieldMaterials:[{wasteTypeId:'foreign',quantity:1}]},{fieldMaterials:[{wasteTypeId:'complete-paper',quantity:0}]},{fieldMaterials:[{wasteTypeId:'complete-paper',quantity:1.0001}]}])await call('POST','/material-intakes',{...base,...changed,operationId:randomUUID()},400);
  // A failure after creating the first lot rolls back the entire collection and generator totals.
  await prisma.wasteStockItem.create({data:{id:'invalid-unit-field',cooperativeId:'coop-a',name:'Incompatível',category:'Teste',unit:'LITER',defaultUnit:'KG'}});
  const bad={...base,operationId:randomUUID(),fieldMaterials:[{wasteTypeId:'complete-paper',quantity:1},{wasteTypeId:'invalid-unit-field',quantity:2}]};
  const count=await prisma.wasteStockLot.count();await call('POST','/material-intakes',bad,400);assert.equal(await prisma.collection.count({where:{intakeOperationId:bad.operationId}}),0);assert.equal(await prisma.wasteStockLot.count(),count);
  assert.equal(Number((await prisma.generator.findUniqueOrThrow({where:{id:'gen-a'}})).totalKg),Math.round((before+12.345)*1000)/1000);
  const pending=(await call('POST','/material-intakes',{...base,operationId:randomUUID(),processingMode:'PENDING_WEIGHT',fieldConfirmed:false,fieldMaterials:[{wasteTypeId:'complete-oil'}]},201)).collection;
  assert.equal(pending.status,'COLLECTED');assert.equal(pending.quantityReviewVersion,0);assert.equal(pending.intakeOrigin.pendingReason,'WEIGHING');assert.equal(await prisma.wasteStockLot.count({where:{originCollectionId:pending.id}}),0);
  const mixed=(await call('POST','/material-intakes',{...base,operationId:randomUUID(),processingMode:'MIXED_BAG',fieldConfirmed:false,fieldMaterials:[],origin:{description:'Bag misturada para triagem'}},201)).collection;
  assert.equal(mixed.status,'COLLECTED');assert.equal(mixed.intakeOrigin.pendingReason,'MIXED_BAG');assert.equal(await prisma.collectionMaterial.count({where:{collectionId:mixed.id}}),0);
  await call('POST','/material-intakes',{...base,operationId:randomUUID(),processingMode:'MIXED_BAG'},400);
  assert((await call('GET','/mixed-bags/context')).collections.some((v:any)=>v.id===mixed.id));
  assert(!(await call('GET','/waste-workspace/collections?stage=receipt&origin=COOPERATIVE')).collections.some((v:any)=>v.id===c.id));
  const rows=(await call('GET','/waste-workspace/collections?origin=COOPERATIVE')).collections;
  assert(rows.some((v:any)=>v.id===c.id&&v.intakeOrigin.completedInField));assert.equal(await prisma.extraCollectionOrder.count(),0);assert.equal(await prisma.schedule.count(),0);
  console.log('PASS: atomic field completion/stock/lot/audit, kg vs liters, exact replay and concurrency, quantity/catalog/role/tenant guards, full rollback, field acceptance included in analytics without headquarters action, pending weight and mixed bag modes');
}
