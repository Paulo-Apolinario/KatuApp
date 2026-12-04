import {Prisma} from '@prisma/client';
import {z} from 'zod';
import {civilDay} from '../analytics/participation.schemas';
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;},'Informe uma data válida.');
export const historicalIntakeSchema=z.object({
 operationId:z.string().uuid(),collectionDate:day,collectionTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),receivedDate:day,
 generatorId:z.string().trim().min(1).max(100).optional(),origin:z.object({name:z.string().trim().max(150).default(''),address:z.string().trim().max(500).default(''),description:z.string().trim().max(1500).default(''),team:z.string().trim().max(300).default('')}).strict(),
 materials:z.array(z.object({wasteTypeId:z.string().trim().min(1).max(100),quantity:z.number().positive().max(1e9).refine(v=>new Prisma.Decimal(v).decimalPlaces()<=3,'Use até três casas decimais.')}).strict()).min(1).max(100).refine(v=>new Set(v.map(m=>m.wasteTypeId)).size===v.length,'Agrupe as quantidades do mesmo material.'),
 reference:z.string().trim().max(150).default(''),reason:z.string().trim().min(5).max(1000),storageLocation:z.string().trim().min(2).max(100).default('Sede da cooperativa'),notes:z.string().trim().max(3000).default(''),confirmedUnregistered:z.literal(true),duplicateJustification:z.string().trim().min(10).max(1000).optional(),
}).strict().superRefine((v,c)=>{
 if(v.collectionDate>=civilDay())c.addIssue({code:'custom',path:['collectionDate'],message:'Use uma data de coleta anterior a hoje.'});
 if(v.receivedDate<v.collectionDate||v.receivedDate>civilDay())c.addIssue({code:'custom',path:['receivedDate'],message:'A entrada na cooperativa deve ser entre a coleta e hoje.'});
 if(!v.generatorId&&v.origin.name.length<2)c.addIssue({code:'custom',path:['origin','name'],message:'Informe a origem ou selecione um gerador.'});
});
export function historicalInput(data:z.infer<typeof historicalIntakeSchema>){return {
 operationId:data.operationId,kind:'PICKUP',performedByCooperative:true,processingMode:'COMPLETE',fieldConfirmed:true,generatorId:data.generatorId,collectedAt:new Date(`${data.collectionDate}T${data.collectionTime||'00:00'}:00-03:00`).toISOString(),origin:data.origin,fieldMaterials:data.materials,notes:data.notes,
 registrationContext:{source:'HISTORICAL_PANEL',collectionDate:data.collectionDate,collectionTime:data.collectionTime||null,receivedDate:data.receivedDate,reference:data.reference,reason:data.reason,storageLocation:data.storageLocation,duplicateJustification:data.duplicateJustification||null},
};}
export async function historicalDuplicates(tx:Prisma.TransactionClient,cooperativeId:string,input:any,originName:string){
 const h=input.registrationContext;if(!h)return [];
 const start=new Date(`${h.collectionDate}T00:00:00-03:00`),end=new Date(start.getTime()+86400000);
 const rows=await tx.collection.findMany({where:{cooperativeId,status:{not:'CANCELLED'},collectedAt:{gte:start,lt:end},...(input.generatorId?{generatorId:input.generatorId}:{generatorId:null,intakeOrigin:{path:['name'],equals:originName}})},include:{collectionMaterials:true},orderBy:[{createdAt:'desc'},{id:'desc'}]});
 const signature=(ms:any[])=>ms.map(m=>`${m.wasteTypeId}:${new Prisma.Decimal(m.quantity).toString()}`).sort().join('|');
 const wanted=signature(input.fieldMaterials);
 return rows.filter(r=>signature(r.collectionMaterials)===wanted).slice(0,5).map(r=>({id:r.id,collectedAt:r.collectedAt,createdAt:r.createdAt,reference:(r.intakeOrigin as any)?.historicalReference||null}));
}
