import express, { Router } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
import { saleWindow, deliveryDate, serverNow } from '../lib/time.js';
import { lockStock, reservedPieces } from '../lib/reservations.js';
import { createRazorpayClient, verifyCheckoutSignature, verifyWebhookSignature, isCapturedExpectedPayment } from '../lib/razorpay.js';

const inputSchema = z.object({ addressId: z.uuid(), items: z.array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(100), customizationOption: z.string().trim().max(40).optional() }).strict()).min(1).max(50), note: z.string().trim().max(500).optional() }).strict().refine((x) => new Set(x.items.map((i) => i.productId)).size === x.items.length);
function hash(input) { return createHash('sha256').update(JSON.stringify({ ...input, items: [...input.items].sort((a,b) => a.productId.localeCompare(b.productId)) })).digest('hex'); }
function publicCheckout(c, keyId) { return { id:c.id, status:c.status, razorpayOrderId:c.razorpayOrderId, amountPaise:c.amountPaise, currency:'INR', keyId, deliveryDate:c.deliveryDate, expiresAt:c.expiresAt, orderId:c.orderId, warning: c.kind === 'OFFAL' ? 'Your offal is reserved for up to five minutes, until the ordering window closes.' : 'Complete payment before 12:30 AM India time to keep the delivery date shown.' }; }
function client(config) {
  if (!config.razorpayKeyId || !config.razorpayKeySecret || !config.razorpayWebhookSecret) throw new ApiError(503, 'PAYMENTS_NOT_CONFIGURED', 'Online payments are not configured yet.');
  return config.razorpayClient || createRazorpayClient({ keyId:config.razorpayKeyId, keySecret:config.razorpayKeySecret });
}

export function paymentRoutes(db, auth, config) {
  const router = Router();
  router.use(auth.authenticate);
  router.post('/checkouts', async (req,res) => {
    const gateway = client(config);
    const input=inputSchema.parse(req.body);
    const key=z.string().trim().min(8).max(100).parse(req.get('Idempotency-Key'));
    const requestHash=hash(input);
    const existing=await db.paymentCheckout.findUnique({where:{userId_idempotencyKey:{userId:req.user.id,idempotencyKey:key}}});
    if (existing) {
      if (existing.requestHash!==requestHash) throw new ApiError(409,'IDEMPOTENCY_MISMATCH','This checkout key was already used for a different cart.');
      return res.status(200).json({data:publicCheckout(existing,config.razorpayKeyId)});
    }
    const checkout=await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${req.user.id + ':checkout:' + key},0))::text AS locked`;
      const prior=await tx.paymentCheckout.findUnique({where:{userId_idempotencyKey:{userId:req.user.id,idempotencyKey:key}}});
      if(prior) { if(prior.requestHash!==requestHash) throw new ApiError(409,'IDEMPOTENCY_MISMATCH','Checkout key already used.'); return null; }
      const now=await serverNow(tx), address=await tx.address.findFirst({where:{id:input.addressId,userId:req.user.id}});
      if(!address) throw new ApiError(400,'INVALID_ADDRESS','Select one of your saved delivery addresses.');
      const products=await tx.product.findMany({where:{id:{in:input.items.map(i=>i.productId)},active:true}});
      if(products.length!==input.items.length) throw new ApiError(409,'PRODUCT_UNAVAILABLE','One or more products are unavailable.');
      const hasOffal=products.some(p=>p.category==='OFFAL');
      if(hasOffal&&products.some(p=>p.category!=='OFFAL')) throw new ApiError(400,'MIXED_CART','Offal and regular products must be ordered separately.');
      const kind=hasOffal?'OFFAL':'REGULAR', window=saleWindow(now);
      if(hasOffal&&!window.open) throw new ApiError(409,'OFFAL_CLOSED','Offal orders are open from 6:00 AM until 9:00 AM India time.');
      const byId=new Map(products.map(p=>[p.id,p]));
      const lines=[...input.items].sort((a,b)=>a.productId.localeCompare(b.productId)).map(i=>{const p=byId.get(i.productId);if(i.customizationOption&&!p.customizationOptions.includes(i.customizationOption))throw new ApiError(400,'INVALID_CUSTOMIZATION',`${p.name} does not support that option.`);if(p.customizationOptions.length&&p.customizationRequired&&!i.customizationOption)throw new ApiError(400,'CUSTOMIZATION_REQUIRED',`${p.name} requires a valid selection.`);if(!p.customizationOptions.length&&i.customizationOption)throw new ApiError(400,'INVALID_CUSTOMIZATION',`${p.name} does not support customization.`);return {productId:p.id,productName:p.name,unitLabel:p.unitLabel,unitPricePaise:p.pricePaise,quantity:i.quantity,lineTotalPaise:p.pricePaise*i.quantity,customizationOption:i.customizationOption||null};});
      const subtotalPaise=lines.reduce((n,l)=>n+l.lineTotalPaise,0), settings=await tx.storeSettings.findUniqueOrThrow({where:{id:1}});
      const deliveryPaise=subtotalPaise>=settings.freeDeliveryThresholdPaise?0:settings.deliveryFeePaise, amountPaise=subtotalPaise+deliveryPaise;
      if(!Number.isSafeInteger(amountPaise)||amountPaise<100||amountPaise>2147483647) throw new ApiError(400,'INVALID_TOTAL','Online payment total is outside the supported range.');
      // India midnight plus 30 minutes; existing checkout keeps the date shown to the customer.
      const expiresAt=hasOffal?new Date(Math.min(now.getTime()+300000,window.end.getTime())):new Date(window.date.getTime()+86400000-(330-30)*60000);
      if(hasOffal) for(const line of lines) {
        const dateKey=window.date.toISOString().slice(0,10); await lockStock(tx,line.productId,dateKey);
        const stock=await tx.offalDailyStock.findUnique({where:{productId_saleDate:{productId:line.productId,saleDate:window.date}}});
        const held=await reservedPieces(tx,line.productId,dateKey);
        if(!stock||stock.allocated-stock.sold-held<line.quantity) throw new ApiError(409,'INSUFFICIENT_STOCK','Offal stock changed. Please refresh your cart.');
      }
      const current=await serverNow(tx);
      if(hasOffal&&(!saleWindow(current).open||current>=expiresAt)) throw new ApiError(409,'OFFAL_CLOSED','Offal ordering has closed.');
      const snapshot={ addressSnapshot:{label:address.label,recipient:address.recipient,phone:address.phone,line1:address.line1,line2:address.line2,city:address.city,postalCode:address.postalCode,instructions:address.instructions},note:input.note||null,lines,subtotalPaise,deliveryPaise };
      return tx.paymentCheckout.create({data:{userId:req.user.id,idempotencyKey:key,requestHash,kind,snapshot,amountPaise,deliveryDate:deliveryDate(now,kind),expiresAt,createdAt:now,...(hasOffal&&{reservations:{create:lines.map(l=>({productId:l.productId,saleDate:window.date,quantity:l.quantity,expiresAt}))}})}});
    });
    if(!checkout) {const retry=await db.paymentCheckout.findUniqueOrThrow({where:{userId_idempotencyKey:{userId:req.user.id,idempotencyKey:key}}}); return res.status(200).json({data:publicCheckout(retry,config.razorpayKeyId)});}
    // No automatic retry on uncertain provider responses: reconcile by the unique receipt.
    let gatewayOrder;
    try { gatewayOrder=await gateway.createOrder({amountPaise:checkout.amountPaise,receipt:checkout.id}); }
    catch { throw new ApiError(503,'PAYMENT_SETUP_UNCERTAIN','Payment setup could not be confirmed. Please contact support before retrying.'); }
    if(!/^order_[A-Za-z0-9]+$/.test(gatewayOrder.id)||gatewayOrder.amount!==checkout.amountPaise||gatewayOrder.currency!=='INR') throw new ApiError(502,'PAYMENT_SETUP_UNCERTAIN','Payment setup could not be confirmed. Please contact support.');
    const updated=await db.paymentCheckout.update({where:{id:checkout.id},data:{razorpayOrderId:gatewayOrder.id,status:'PENDING'}});
    res.status(201).json({data:publicCheckout(updated,config.razorpayKeyId)});
  });
  router.post('/checkouts/:id/verify',async(req,res)=>{
    client(config);
    const id=z.uuid().parse(req.params.id);
    const input=z.object({paymentId:z.string().regex(/^pay_[A-Za-z0-9]+$/),signature:z.string().regex(/^[a-fA-F0-9]{64}$/)}).strict().parse(req.body);
    const c=await db.paymentCheckout.findFirst({where:{id,userId:req.user.id}});
    if(!c || !c.razorpayOrderId) throw new ApiError(404,'NOT_FOUND','Checkout not found.');
    if(!verifyCheckoutSignature({storedOrderId:c.razorpayOrderId,paymentId:input.paymentId,signature:input.signature,keySecret:config.razorpayKeySecret})) throw new ApiError(400,'INVALID_SIGNATURE','Payment signature is invalid.');
    const settled=await settlePayment(db,config,c.id,input.paymentId);
    res.json({data:publicCheckout(settled,config.razorpayKeyId)});
  });
  router.get('/checkouts/:id',async(req,res)=>{
    const id=z.uuid().parse(req.params.id); const c=await db.paymentCheckout.findFirst({where:{id,userId:req.user.id}});
    if(!c) throw new ApiError(404,'NOT_FOUND','Checkout not found.'); res.json({data:publicCheckout(c,config.razorpayKeyId)});
  });
  return router;
}

export async function settlePayment(db, config, checkoutId, paymentId) {
  const gateway=client(config);
  const c=await db.paymentCheckout.findUnique({where:{id:checkoutId}});
  if(!c || !c.razorpayOrderId) throw new ApiError(404,'NOT_FOUND','Checkout not found.');
  if(c.paymentId===paymentId && (c.status==='CONFIRMED'||c.status==='REFUNDED')) return c;
  if(c.paymentId===paymentId && (c.status==='REFUND_REQUIRED'||c.status==='REFUND_PENDING')) return attemptRefund(db,config,c.id);
  const payment=await gateway.fetchPayment(paymentId);
  if(!isCapturedExpectedPayment(payment,{orderId:c.razorpayOrderId,amountPaise:c.amountPaise})) throw new ApiError(409,'PAYMENT_NOT_CAPTURED','Payment is not confirmed as captured.');
  const result=await db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${checkoutId + ':settle'},0))::text AS locked`;
    const current=await tx.paymentCheckout.findUniqueOrThrow({where:{id:checkoutId}});
    if(current.paymentId && current.paymentId!==paymentId) throw new ApiError(409,'PAYMENT_MISMATCH','A different payment was already processed for this checkout.');
    if(current.status==='CONFIRMED'||current.status==='REFUNDED'||current.status==='REFUND_PENDING'||current.status==='REFUND_REQUIRED') return current;
    const now=await serverNow(tx), snapshot=current.snapshot;
    let allowed=now<current.expiresAt;
    if(current.kind==='OFFAL') {
      const window=saleWindow(now), dateKey=current.deliveryDate.toISOString().slice(0,10);
      allowed=window.open && window.date.getTime()===current.deliveryDate.getTime();
      for(const line of snapshot.lines) {
        await lockStock(tx,line.productId,dateKey);
        const stock=await tx.offalDailyStock.findUnique({where:{productId_saleDate:{productId:line.productId,saleDate:current.deliveryDate}}});
        const held=await reservedPieces(tx,line.productId,dateKey,current.id);
        if(!stock||stock.allocated-stock.sold-held<line.quantity) allowed=false;
      }
      if(allowed) {
        const check=await serverNow(tx); if(!saleWindow(check).open || saleWindow(check).date.getTime()!==current.deliveryDate.getTime()) allowed=false;
      }
    }
    if(!allowed) return tx.paymentCheckout.update({where:{id:current.id},data:{status:'REFUND_REQUIRED',paymentId}});
    if(current.kind==='OFFAL') for(const line of snapshot.lines) await tx.offalDailyStock.update({where:{productId_saleDate:{productId:line.productId,saleDate:current.deliveryDate}},data:{sold:{increment:line.quantity}}});
    const order=await tx.order.create({data:{userId:current.userId,kind:current.kind,paymentMethod:'RAZORPAY',createdAt:now,addressSnapshot:snapshot.addressSnapshot,note:snapshot.note,deliveryDate:current.deliveryDate,subtotalPaise:snapshot.subtotalPaise,deliveryPaise:snapshot.deliveryPaise,totalPaise:current.amountPaise,idempotencyKey:`rzp-${current.id}`,requestHash:current.requestHash,items:{create:snapshot.lines}}});
    return tx.paymentCheckout.update({where:{id:current.id},data:{status:'CONFIRMED',paymentId,orderId:order.id}});
  });
  if(result.status==='REFUND_REQUIRED'||result.status==='REFUND_PENDING') return attemptRefund(db,config,result.id);
  return result;
}

export async function attemptRefund(db,config,checkoutId) {
  const c=await db.paymentCheckout.findUniqueOrThrow({where:{id:checkoutId}});
  if(c.status!=='REFUND_REQUIRED'&&c.status!=='REFUND_PENDING') return c;
  // This key is stable across callbacks, process restarts and retry attempts.
  const refund=await client(config).refundPayment(c.paymentId,c.amountPaise,`rf_${c.id.replaceAll('-', '')}`);
  if(!refund?.id || refund.payment_id!==c.paymentId || refund.amount!==c.amountPaise) throw new Error('Refund response requires reconciliation.');
  return db.paymentCheckout.update({where:{id:c.id},data:{status:refund.status==='processed'?'REFUNDED':'REFUND_PENDING',refundId:refund.id}});
}

export function paymentWebhook(db,config) {
  return [express.raw({type:'application/json',limit:'256kb'}),async(req,res)=>{
    client(config);
    if(!verifyWebhookSignature({rawBody:req.body,signature:req.get('X-Razorpay-Signature'),webhookSecret:config.razorpayWebhookSecret})) throw new ApiError(400,'INVALID_SIGNATURE','Invalid webhook signature.');
    let event; try {event=JSON.parse(req.body.toString('utf8'));} catch {throw new ApiError(400,'INVALID_JSON','Invalid JSON.');}
    if(event.event!=='payment.captured' && event.event!=='order.paid' && event.event!=='payment.failed') return res.status(204).end();
    const payment=event.payload?.payment?.entity;
    if(!payment?.order_id||!payment?.id) throw new ApiError(400,'INVALID_EVENT','Payment details are missing.');
    const c=await db.paymentCheckout.findUnique({where:{razorpayOrderId:payment.order_id}});
    // Non-2xx makes Razorpay retry if the checkout is still being persisted.
    if(!c) throw new ApiError(503,'CHECKOUT_NOT_READY','Checkout is not ready.');
    if(event.event==='payment.failed') {
      if (!/^pay_[A-Za-z0-9]+$/.test(payment.id) || payment.status !== 'failed') throw new ApiError(400,'INVALID_EVENT','Invalid failed payment.');
      await db.paymentFailure.upsert({ where: { paymentId: payment.id }, create: { checkoutId: c.id, paymentId: payment.id, errorCode: typeof payment.error_code === 'string' ? payment.error_code.slice(0,100) : null }, update: {} });
      return res.status(204).end();
    }
    await settlePayment(db,config,c.id,payment.id);
    res.status(204).end();
  }];
}
