import {historicalTests} from "./historical.integration";
import {fieldCompletionTests} from "./field-completion.integration";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../src/lib/prisma";
import { buildApp } from "../../src/app";
import { relations } from "../../src/modules/analytics/participation.service";
import { participationQuery, civilDay } from "../../src/modules/analytics/participation.schemas";
async function main() {
  const url = new URL(process.env.DATABASE_URL || "");
  if (url.hostname !== "127.0.0.1" || url.port !== "54347" || process.env.KATUA_INTAKES_TEST !== "1") throw Error("Somente banco descartável local.");
  const app = await buildApp();
  try {
    for (const id of ["a", "b"]) {
      await prisma.user.create({ data: { id, email: id + "@qa.invalid", passwordHash: "unused", displayName: id, role: "COOPERATIVE" } });
      await prisma.cooperative.create({ data: { id: "coop-" + id, userId: id, name: id } });
      await prisma.generator.create({ data: { id: "gen-" + id, cooperativeId: "coop-" + id, name: "Gerador " + id, type: "SMALL", address: "Rua da Origem, 123", phone: "85999991111" } });
    }
    await prisma.user.create({ data: { id: "cat", email: "cat@qa.invalid", passwordHash: "unused", displayName: "Catador", role: "COLLECTOR" } });
    await prisma.collector.create({ data: { id: "collector", userId: "cat", cooperativeId: "coop-a", name: "Catador" } });
    await prisma.wasteStockItem.create({ data: { id: "paper", cooperativeId: "coop-a", name: "Papelão", category: "Papel", unit: "KG", defaultUnit: "KG" } });
    await prisma.wasteStockItem.create({ data: { id: "oil", cooperativeId: "coop-a", name: "Óleo", category: "Óleo", unit: "LITER", defaultUnit: "LITER" } });
    const call = async (method: "GET" | "POST", url: string, payload?: any, status = 200, who = "a") => {
      const r = await app.inject({ method, url, payload, headers: { authorization: "Bearer " + app.jwt.sign({ sub: who, role: who === "cat" ? "COLLECTOR" : "COOPERATIVE", authVersion: 0 }) } });
      assert.equal(r.statusCode, status, r.body); return r.json();
    };
    const direct = { operationId: randomUUID(), kind: "DIRECT", generatorId: "gen-a", origin: { name: "Não confiar neste nome" } };
    const c = (await call("POST", "/material-intakes", direct, 201)).collection;
    assert.equal(c.generatorId, "gen-a"); assert.equal(c.intakeOrigin.name, "Gerador a"); assert.equal(c.intakeOrigin.address, "Rua da Origem, 123"); assert.equal(c.status, "RECEIVED"); assert(c.receivedAt); assert.equal(c.collectorId, null); assert.equal(c.intakeDelivererId, null);
    assert.equal((await call("POST", "/material-intakes", direct, 201)).collection.id, c.id);
    await call("POST", "/material-intakes", { ...direct, notes: "Alteração" }, 409);
    await call("POST", "/material-intakes", { ...direct, operationId: randomUUID(), generatorId: "gen-b" }, 404);
    await call("POST", "/material-intakes", { ...direct, operationId: randomUUID() }, 404, "b");
    await call("POST", "/material-intakes", { ...direct, operationId: randomUUID() }, 403, "cat");
    await call("POST", "/material-intakes", { ...direct, operationId: randomUUID(), delivererId: randomUUID() }, 400);
    const person = (await prisma.intakeDeliverer.create({ data: { id: randomUUID(), cooperativeId: "coop-a", name: "Entregador avulso", normalizedName: "entregador avulso", creationHash: "qa", createdByUserId: "a", updatedByUserId: "a" } }));
    const avulso = (await call("POST", "/material-intakes", { operationId: randomUUID(), kind: "DIRECT", delivererId: person.id, origin: {} }, 201)).collection;
    assert.equal(avulso.intakeDelivererId, person.id); assert.equal(avulso.generatorId, null);
    const anonymous = (await call("POST", "/material-intakes", { operationId: randomUUID(), kind: "DIRECT", origin: {} }, 201)).collection;
    const pickupBody = { operationId: randomUUID(), kind: "PICKUP", performedByCooperative: true, generatorId: "gen-a", origin: { address: "Rua da retirada, 45" } };
    const pickup = (await call("POST", "/material-intakes", pickupBody, 201)).collection;
    assert.equal(pickup.status, "COLLECTED"); assert(pickup.collectedAt); assert.equal(pickup.receivedAt, null); assert.equal(pickup.collectorId, null); assert.equal(pickup.intakeOrigin.performedBy, "COOPERATIVE"); assert.equal(pickup.intakeOrigin.registeredByUserId, "a");
    assert.equal((await call("POST", "/material-intakes", pickupBody, 201)).collection.id, pickup.id);
    await call("POST", "/material-intakes", { ...pickupBody, operationId: randomUUID(), collectorId: "collector" }, 400);
    await call("POST", "/material-intakes", { ...direct, operationId: randomUUID(), performedByCooperative: true }, 400);
    assert.equal((await call("POST", "/material-intakes", { ...pickupBody, operationId: randomUUID(), origin: {} }, 201)).collection.intakeOrigin.address,"Rua da Origem, 123");
    await call("POST", `/material-intakes/${pickup.id}/weigh`, { operationId: randomUUID(), materials: [{ wasteTypeId: "paper", quantity: 30, unit: "KG" }] }, 409);
    await call("POST", `/material-intakes/${pickup.id}/arrive`, {}, 404, "b");
    assert.equal((await call("POST", `/material-intakes/${pickup.id}/arrive`, {})).collection.status, "RECEIVED");
    const weighing = { operationId: randomUUID(), materials: [{ wasteTypeId: "paper", quantity: 30, unit: "KG" }, { wasteTypeId: "oil", quantity: 10, unit: "LITER" }] };
    await call("POST", `/material-intakes/${pickup.id}/weigh`, weighing);
    await call("POST", `/material-intakes/${pickup.id}/weigh`, weighing);
    assert.equal(await prisma.collectionMaterial.count({ where: { collectionId: pickup.id } }), 2);
    assert.equal(Number((await prisma.collection.findUniqueOrThrow({ where: { id: pickup.id } })).totalWeightKg), 30);
    assert.equal(Number((await prisma.generator.findUniqueOrThrow({ where: { id: "gen-a" } })).totalKg), 30);
    const directWeighing = { operationId: randomUUID(), materials: [{ wasteTypeId: "paper", quantity: 12, unit: "KG" }] };
    await call("POST", `/material-intakes/${c.id}/weigh`, directWeighing);
    await call("POST", `/material-intakes/${c.id}/weigh`, directWeighing);
    assert.equal(Number((await prisma.generator.findUniqueOrThrow({ where: { id: "gen-a" } })).totalKg), 42);
    const scheduled = (await call("POST", "/material-intakes", { operationId: randomUUID(), kind: "PICKUP", origin: { address: "Rua avulsa, 55" } }, 201)).collection;
    assert.equal(scheduled.status, "PENDING"); assert.equal(scheduled.collectedAt, null);
    assert.equal(Number((await prisma.collector.findUniqueOrThrow({ where: { id: "collector" } })).totalKg), 0);
    assert.equal((await call("GET", "/cooperative-field/generators/gen-a")).collections.filter((v: any) => [c.id, pickup.id].includes(v.id)).length, 2);
    assert.equal((await call("GET", "/material-intakes", undefined, 200, "b")).pagination.total, 0);
    await prisma.wasteStockItem.create({ data: { id: "foreign", cooperativeId: "coop-b", name: "Material estrangeiro", category: "Teste", unit: "KG", defaultUnit: "KG" } });
    await prisma.wasteStockItem.create({ data: { id: "inactive", cooperativeId: "coop-a", name: "Inativo", category: "Teste", unit: "KG", defaultUnit: "KG", isActive: false } });
    const catalog = await call("GET", "/waste-workspace/catalog?limit=20");
    assert(catalog.items.some((v: any) => v.id === "paper"));
    assert(!catalog.items.some((v: any) => ["foreign", "inactive"].includes(v.id)));
    const withCatalog = { operationId: randomUUID(), kind: "PICKUP", performedByCooperative: true, catalogMaterialIds: ["paper", "oil"], origin: { address: "Rua dos materiais, 100", description: "Dois sacos misturados e uma bombona de óleo." } };
    const informed = (await call("POST", "/material-intakes", withCatalog, 201)).collection;
    assert.deepEqual(informed.intakeOrigin.catalogMaterials, [{ wasteTypeId: "paper", name: "Papelão", category: "Papel", unit: "KG" }, { wasteTypeId: "oil", name: "Óleo", category: "Óleo", unit: "LITER" }]);
    assert.equal(informed.intakeOrigin.description, withCatalog.origin.description);
    assert.equal(Number(informed.totalWeightKg), 0);
    assert.equal(await prisma.collectionMaterial.count({ where: { collectionId: informed.id } }), 0);
    assert.equal(await prisma.collectionWasteEntry.count({ where: { collectionId: informed.id } }), 0);
    assert.equal((await call("POST", "/material-intakes", withCatalog, 201)).collection.id, informed.id);
    await call("POST", "/material-intakes", { ...withCatalog, catalogMaterialIds: ["paper"] }, 409);
    for (const ids of [["foreign"], ["inactive"], ["missing"], ["paper", "paper"], Array.from({length:101}, (_,i)=>"material-"+i)])
      await call("POST", "/material-intakes", { ...withCatalog, operationId: randomUUID(), catalogMaterialIds: ids }, 400);
    const fieldBody={operationId:randomUUID(),kind:"PICKUP",performedByCooperative:true,generatorId:"gen-a",collectedAt:new Date(Date.now()-3600000).toISOString(),origin:{team:"Equipe da cooperativa",description:"Coleta em campo"},fieldMaterials:[{wasteTypeId:"paper",quantity:10.125},{wasteTypeId:"oil"}]};
    const totalBefore=Number((await prisma.generator.findUniqueOrThrow({where:{id:"gen-a"}})).totalKg);
    const field=(await call("POST","/material-intakes",fieldBody,201)).collection;
    assert.equal(field.status,"COLLECTED");assert.equal(field.quantityReviewVersion,0);assert.equal(field.receivedAt,null);assert.equal(field.collectorId,null);assert.equal(field.collectedAt,fieldBody.collectedAt);assert.equal(field.intakeOrigin.registeredByName,"a");
    assert.equal(field.collectionMaterials.length,2);assert.equal(Number(field.collectionMaterials.find((m:any)=>m.wasteTypeId==="oil").quantity),0);assert.equal(field.collectionMaterials.find((m:any)=>m.wasteTypeId==="oil").reportedQuantity,null);assert.equal(Number(field.totalWeightKg),10.125);
    await call("POST","/material-intakes",fieldBody,201);assert.equal(Number((await prisma.generator.findUniqueOrThrow({where:{id:"gen-a"}})).totalKg),totalBefore+10.125);
    assert.equal(await prisma.extraCollectionOrder.count(),0);assert.equal(await prisma.schedule.count(),0);assert.equal(await prisma.wasteStockLot.count(),0);
    await call("POST","/material-intakes",{...fieldBody,collectedAt:new Date(Date.now()-7200000).toISOString()},409);
    for(const fields of [{performedByCooperative:false},{fieldMaterials:[{wasteTypeId:"foreign",quantity:1}]},{fieldMaterials:[{wasteTypeId:"inactive",quantity:1}]},{fieldMaterials:[{wasteTypeId:"paper",quantity:0}]},{fieldMaterials:[{wasteTypeId:"paper",quantity:1.0001}]},{fieldMaterials:[{wasteTypeId:"paper"},{wasteTypeId:"paper"}]},{collectedAt:new Date(Date.now()+3600000).toISOString()}])await call("POST","/material-intakes",{...fieldBody,...fields,operationId:randomUUID()},400);
    await call("POST","/material-intakes",{...fieldBody,operationId:randomUUID()},403,"cat");
    const pendingEntry=await prisma.collectionWasteEntry.findFirstOrThrow({where:{collectionId:field.id,wasteTypeId:"paper"}});
    const premature={operationId:randomUUID(),collectionWasteEntryId:pendingEntry.id,type:"STOCK",quantity:1,unit:"KG",stockItemId:"paper"};
    await call("POST","/collection-waste-destinations",premature,409);
    await call("POST",`/material-intakes/${field.id}/arrive`,{});await call("POST",`/material-intakes/${field.id}/arrive`,{});
    await call("POST","/collection-waste-destinations",{...premature,operationId:randomUUID()},409);
    const items=field.collectionMaterials.map((m:any)=>({materialId:m.id,quantity:m.wasteTypeId==="oil"?8:10.125}));await call("POST",`/collections/${field.id}/review-quantities`,{expectedVersion:0,items});
    assert.equal(Number((await prisma.generator.findUniqueOrThrow({where:{id:"gen-a"}})).totalKg),totalBefore+10.125);assert.equal((await prisma.collection.findUniqueOrThrow({where:{id:field.id}})).quantityReviewVersion,1);assert.equal(await prisma.collectionWasteEntry.count({where:{collectionId:field.id}}),2);
    const ownHistory=await call("GET","/material-intakes?performedByCooperative=true");assert(ownHistory.items.every((v:any)=>v.intakeOrigin.performedBy==="COOPERATIVE"));
    assert.equal((await call("GET","/material-intakes?performedByCooperative=true",undefined,200,"b")).items.length,0);
    console.log("PASS: direct field registration, dated collection, optional quantities, liters separated, no approval/order/stock, duplicate protection, own scope and receipt/review integration");
    // Panel continuation: same collection, stock only after review/destination.
    const panelBefore = await call("GET", "/waste-workspace/collections?origin=COOPERATIVE");
    assert(panelBefore.collections.some((v:any)=>v.id===field.id && v.intakeOrigin.registeredByName === "a" && v.collectionMaterials.length===2));
    assert(panelBefore.collections.every((v:any)=>v.intakeOrigin.performedBy === "COOPERATIVE"));
    assert.equal((await call("GET", "/waste-workspace/collections?origin=COOPERATIVE", undefined, 200, "b")).collections.length,0);
    const oilEntry = await prisma.collectionWasteEntry.findFirstOrThrow({where:{collectionId:field.id,wasteTypeId:"oil"}});
    const destBody={operationId:randomUUID(),collectionWasteEntryId:oilEntry.id,type:"STOCK",quantity:8,unit:"LITER",stockItemId:"oil"};
    await call("POST","/collection-waste-destinations",destBody,201);
    const lotsBeforeReplay=await prisma.wasteStockLot.count();
    const replay=await app.inject({method:"POST",url:"/collection-waste-destinations",payload:destBody,headers:{authorization:"Bearer "+app.jwt.sign({sub:"a",role:"COOPERATIVE",authVersion:0})}});
    assert([200,201].includes(replay.statusCode),replay.body);assert.equal(await prisma.wasteStockLot.count(),lotsBeforeReplay);
    const oilLot=await prisma.wasteStockLot.findFirstOrThrow({where:{stockItemId:"oil"}});assert.equal(Number(oilLot.availableQuantity),8);assert.equal(oilLot.unit,"LITER");
    const bagSource=(await call("POST","/material-intakes",{operationId:randomUUID(),kind:"PICKUP",performedByCooperative:true,generatorId:"gen-a",origin:{description:"Bag ainda misturada",team:"Equipe bag"}},201)).collection;
    await call("POST",`/material-intakes/${bagSource.id}/arrive`,{});
    const ctx=await call("GET","/mixed-bags/context");assert(ctx.collections.some((v:any)=>v.id===bagSource.id));assert(!ctx.collections.some((v:any)=>v.id===field.id));
    const bagBody={operationId:randomUUID(),collectionId:bagSource.id,grossKg:22,tareKg:2,originLabel:"Bag em campo QA",generatorIds:["gen-a"]};
    const bagResult=await call("POST","/mixed-bags",bagBody,201);const bag=bagResult.bag;assert.equal(bag.collectionId,bagSource.id);
    const replayBag=await call("POST","/mixed-bags",bagBody,200);assert.equal(replayBag.bag.id,bag.id);
    const converted=await prisma.collection.findUniqueOrThrow({where:{id:bagSource.id}});assert.equal(converted.intakeKind,"MIXED_BAG");assert.equal((converted.intakeOrigin as any).performedBy,"COOPERATIVE");assert.equal((converted.intakeOrigin as any).team,"Equipe bag");assert.equal((converted.intakeOrigin as any).description,"Bag ainda misturada");assert.equal(converted.collectedAt?.toISOString(),bagSource.collectedAt);
    assert((await call("GET","/material-intakes?performedByCooperative=true")).items.some((v:any)=>v.id===bagSource.id));
    assert((await call("GET","/waste-workspace/collections?origin=COOPERATIVE")).collections.some((v:any)=>v.id===bagSource.id));
    await call("POST","/mixed-bags",{...bagBody,operationId:randomUUID(),collectionId:field.id},409);
    await call("POST","/mixed-bags",{...bagBody,operationId:randomUUID()},404,"b");
    const sorted=await call("POST",`/mixed-bags/${bag.id}/sort`,{operationId:randomUUID(),expectedVersion:bag.version,outputs:[{itemId:"paper",quantityKg:15}],rejectedKg:0,participantIds:["collector"]},201);
    assert(sorted.bag);assert.equal(Number((await prisma.mixedBag.findUniqueOrThrow({where:{id:bag.id}})).sortedKg),15);
    assert(await prisma.wasteStockLot.count({where:{stockItemId:"paper"}})>0);
    assert.equal(await prisma.extraCollectionOrder.count(),0);assert.equal(await prisma.schedule.count(),0);
    console.log("PASS: panel filter/scope, reviewed liters to stock and replay, already-arrived pickup to same bag collection, metadata/history retained, triage creates stock without double entry");
    await prisma.wasteStockItem.update({ where: { id: "paper" }, data: { name: "Papelão atualizado", isActive: false } });
    // Replays preserve the recorded snapshot even after the catalog changes.
    assert.equal((await call("POST", "/material-intakes", withCatalog, 201)).collection.intakeOrigin.catalogMaterials[0].name, "Papelão");
    const registered = (await call("GET", "/material-intakes")).items.find((v: any) => v.id === informed.id);
    assert.equal(registered.intakeOrigin.catalogMaterials[0].name, "Papelão");
    const descriptionOnly = (await call("POST", "/material-intakes", { ...withCatalog, operationId: randomUUID(), catalogMaterialIds: [] }, 201)).collection;
    assert.equal(descriptionOnly.intakeOrigin.description, withCatalog.origin.description);
    assert.equal(descriptionOnly.intakeOrigin.catalogMaterials, undefined);
    const neither = (await call("POST", "/material-intakes", { operationId: randomUUID(), kind: "PICKUP", performedByCooperative: true, origin: { address: "Rua sem identificação, 5" } }, 201)).collection;
    assert.equal(neither.intakeOrigin.description, "");
    console.log("PASS: optional own-cooperative catalog, description only or neither, immutable snapshots, replay safety, unavailable/foreign material rejection and no premature weight/stock");
    const now = new Date(), q = participationQuery.parse({ start: civilDay(now), end: civilDay(now) });
    const buckets = await prisma.$queryRaw<any[]>(Prisma.sql`${relations("coop-a", q, now)} SELECT id,bucket FROM operations WHERE id IN (${c.id},${pickup.id},${avulso.id},${anonymous.id})`);
    assert.equal(buckets.find(v => v.id === c.id)?.bucket, "GENERATOR"); assert.equal(buckets.find(v => v.id === pickup.id)?.bucket, "GENERATOR"); assert.equal(buckets.find(v => v.id === avulso.id)?.bucket, "DELIVERER"); assert.equal(buckets.find(v => v.id === anonymous.id)?.bucket, "UNATTRIBUTED");
    // Ambiguous historical links must still be flagged, never silently attributed.
    await prisma.collection.update({ where: { id: anonymous.id }, data: { generatorId: "gen-a", intakeDelivererId: person.id } });
    const conflicts = await prisma.$queryRaw<any[]>(Prisma.sql`${relations("coop-a", q, new Date())} SELECT bucket FROM operations WHERE id=${anonymous.id}`);
    assert.equal(conflicts[0].bucket, "CONFLICT");
    console.log("PASS: generator delivery, tenant isolation, permissions, avulso compatibility, cooperative pickup, arrival, idempotency, kg/liters, history and analytics");
    await fieldCompletionTests(app);
    await historicalTests(app);
    if(process.env.KATUA_HISTORICAL_BROWSER){
      await app.listen({host:"127.0.0.1",port:3351});
      const token=app.jwt.sign({sub:"a",role:"COOPERATIVE",authVersion:0});
      const child=spawn(process.execPath,[process.env.KATUA_HISTORICAL_BROWSER],{stdio:"inherit",env:{...process.env,PANEL_QA_TOKEN:token}});
      assert.equal(await new Promise(resolve=>child.once("exit",resolve)),0);
    }
    if(process.env.KATUA_PANEL_CONTINUATION_BROWSER){
      await app.listen({host:"127.0.0.1",port:3351});
      const token=app.jwt.sign({sub:"a",role:"COOPERATIVE",authVersion:0});
      const child=spawn(process.execPath,[process.env.KATUA_PANEL_CONTINUATION_BROWSER],{stdio:"inherit",env:{...process.env,PANEL_QA_TOKEN:token,PANEL_QA_BAG:bag.id,PANEL_QA_BAG_COLLECTION:bagSource.id}});
      assert.equal(await new Promise(resolve=>child.once("exit",resolve)),0);
    }
    if(process.env.KATUA_FIELD_PICKUP_BROWSER){
      await prisma.user.create({data:{id:"ui",email:"ui@qa.invalid",passwordHash:"unused",displayName:"Cooperativa em campo QA",role:"COOPERATIVE"}});
      await prisma.cooperative.create({data:{id:"coop-ui",userId:"ui",name:"Cooperativa em campo QA"}});
      await prisma.generator.create({data:{id:"gen-ui",cooperativeId:"coop-ui",name:"Gerador em campo QA",type:"SMALL",address:"Rua da Coleta, 123"}});
      for(const [id,name,unit] of [["paper-ui","Papelão em campo","KG"],["oil-ui","Óleo em campo","LITER"]] as const)await prisma.wasteStockItem.create({data:{id,cooperativeId:"coop-ui",name,category:"Teste",unit,defaultUnit:unit}});
      await app.listen({host:"127.0.0.1",port:3351});
      const token=app.jwt.sign({sub:"ui",role:"COOPERATIVE",authVersion:0});
      const child=spawn(process.execPath,[process.env.KATUA_FIELD_PICKUP_BROWSER],{stdio:"inherit",env:{...process.env,FIELD_PICKUP_UI_TOKEN:token}});
      assert.equal(await new Promise(resolve=>child.once("exit",resolve)),0);
      assert.equal(await prisma.collection.count({where:{cooperativeId:"coop-ui"}}),3);assert.equal(await prisma.extraCollectionOrder.count({where:{cooperativeId:"coop-ui"}}),0);assert.equal(await prisma.wasteStockLot.count({where:{cooperativeId:"coop-ui"}}),2);
    }
  } finally { await app.close(); await prisma.$disconnect(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
