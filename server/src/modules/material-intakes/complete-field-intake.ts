import {createHash,randomUUID} from 'node:crypto';
import { Prisma } from '@prisma/client';
import { generateStockCode } from '../waste-stock/stock-codes';

/** Called only for a newly created, weighed cooperative intake, inside its transaction. */
export async function completeFieldIntake(tx: Prisma.TransactionClient, collectionId: string, cooperativeId: string, userId: string, now: Date) {
  const c = await tx.collection.findUniqueOrThrow({where:{id:collectionId},include:{collectionMaterials:true,collectionWasteEntries:true}});
  const actor = await tx.user.findUniqueOrThrow({where:{id:userId},select:{displayName:true}});
  if(c.cooperativeId!==cooperativeId || c.status!=='COLLECTED' || c.quantityReviewVersion || !c.collectionMaterials.length || c.collectionWasteEntries.length!==c.collectionMaterials.length)
    throw Object.assign(new Error('Não foi possível conferir a coleta em campo.'),{statusCode:409});
  const lots: {id:string;code:string;name:string;quantity:number;unit:string}[]=[];
  // Same lock order for every field intake. Validate the catalogue again under lock.
  for(const itemId of [...new Set(c.collectionMaterials.map(m=>m.wasteTypeId!))].sort())
    await tx.$queryRaw`SELECT id FROM "WasteStockItem" WHERE id=${itemId} AND "cooperativeId"=${cooperativeId} FOR UPDATE`;
  for(const material of c.collectionMaterials){
    const entry=c.collectionWasteEntries.find(e=>e.collectionMaterialId===material.id);
    const item=material.wasteTypeId ? await tx.wasteStockItem.findUnique({where:{id:material.wasteTypeId}}) : null;
    if(!entry || !item || item.cooperativeId!==cooperativeId || !item.isActive || item.status!=='ACTIVE' || item.unit!==material.unit || item.defaultUnit!==material.unit || material.reportedQuantity==null || Number(material.quantity)<=0)
      throw Object.assign(new Error('Revise os materiais e as unidades antes de concluir em campo.'),{statusCode:400});
    const code=generateStockCode('LOT');
    const lot=await tx.wasteStockLot.create({data:{cooperativeId,stockItemId:item.id,code,quantity:material.quantity,availableQuantity:material.quantity,unit:material.unit,status:'AVAILABLE',processingStage:'ARMAZENADO',receivedAt:c.collectedAt||now,origin:'COOPERATIVE_FIELD_APP',storageLocation:'Registrado em campo pela cooperativa',originCollectionId:c.id,originCollectionMaterialId:material.id,originCollectionWasteEntryId:entry.id,createdByUserId:userId,notes:'Entrada conferida e concluída pelo administrador no app da cooperativa.'}});
    await tx.wasteStockMovement.create({data:{cooperativeId,lotId:lot.id,operationId:randomUUID(),operationHash:createHash('sha256').update(`${c.intakeOperationId}:${material.id}:FIELD_IN`).digest('hex'),kind:'FIELD_IN',quantity:material.quantity,unit:material.unit,movementDate:c.collectedAt||now,actorUserId:userId,actorName:actor.displayName,notes:'Pesagem e entrada no estoque concluídas pelo administrador no app da cooperativa.',before:{status:'NEW',processingStage:'ARMAZENADO',availableQuantity:0,version:0},after:{status:lot.status,processingStage:lot.processingStage,availableQuantity:Number(lot.availableQuantity),version:lot.version}}});
    const destination=await tx.collectionWasteDestination.create({data:{cooperativeId,collectionWasteEntryId:entry.id,stockItemId:item.id,stockLotId:lot.id,type:'STOCK',quantity:material.quantity,unit:material.unit,status:'ACTIVE',destinationDate:c.collectedAt||now,createdByUserId:userId,notes:'Entrada no estoque pelo app da cooperativa.',metadata:{source:'COOPERATIVE_FIELD_APP',collectionOperationId:c.intakeOperationId}}});
    await tx.collectionWasteEntry.update({where:{id:entry.id},data:{destinedQuantity:material.quantity,remainingQuantity:0,status:'ADDED_TO_STOCK',origin:'COOPERATIVE_FIELD_CONFIRMED'}});
    await tx.collectionWasteDestinationEvent.create({data:{destinationId:destination.id,actorUserId:userId,actorName:actor.displayName,operation:'CREATED',snapshot:JSON.parse(JSON.stringify({before:null,after:destination,source:'COOPERATIVE_FIELD_APP'}))}});
    lots.push({id:lot.id,code,name:material.nameSnapshot,quantity:Number(material.quantity),unit:material.unit});
  }
  await tx.collectionQuantityReview.create({data:{collectionId:c.id,version:1,actorUserId:userId,actorName:actor.displayName,reason:'Pesagem e conferência confirmadas pelo administrador no app da cooperativa.',previousTotalKg:c.totalWeightKg,confirmedTotalKg:c.totalWeightKg,items:c.collectionMaterials.map(m=>({materialId:m.id,name:m.nameSnapshot,unit:m.unit,reportedQuantity:Number(m.reportedQuantity),previousQuantity:Number(m.quantity),confirmedQuantity:Number(m.quantity)}))}});
  const origin=c.intakeOrigin as Prisma.JsonObject;
  // Acceptance is recorded in the field, without asserting an arrival at headquarters.
  await tx.collection.update({where:{id:c.id},data:{status:'COMPLETED',receivedAt:c.collectedAt||now,receivedByUserId:userId,completedAt:now,completedByUserId:userId,quantityReviewVersion:1,quantitiesReviewedAt:now,intakeOrigin:{...origin,completedInField:true,receiptLocation:"FIELD",stockPostedAt:now.toISOString(),fieldStockLots:lots}}});
}
