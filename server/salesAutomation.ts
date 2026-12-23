import crypto from 'crypto';
import { db } from './db.ts';
import { logIntegrationEvent } from './commerceCrypto.ts';

export async function processFacebookCommentAutomation(input: {
  socialPageId?: number;
  postId: string;
  commentId: string;
  customerName: string;
  customerId?: string;
  commentText: string;
}): Promise<{ ok: boolean; publicReply: string; privateReply?: string }> {
  const text = String(input.commentText || '').trim();
  const lower = text.toLowerCase();
  let intent = 'general_inquiry';
  let publicReply = '';
  let privateReply = '';

  if (/price|daam|dam|koto|price\?/i.test(lower) || /দাম|কত/i.test(text)) {
    intent = 'price_inquiry';
    publicReply = `আসসালামু আলাইকুম ${input.customerName || 'গ্রাহক'}! পণ্যটির দাম এবং বিস্তারিত তথ্য ইনবক্সে জানিয়ে দেওয়া হয়েছে।`;
    privateReply = `হ্যালো! আপনার কমেন্টের জন্য ধন্যবাদ। এই পণ্যের বর্তমান মূল্য এবং স্টক দেখতে আমাদের ওয়েবসাইট ভিজিট করুন অথবা সরাসরি অর্ডার করতে পারেন।`;
  } else if (/size|color|rang|colour|available|stock/i.test(lower) || /সাইজ|কালার|স্টক|রং/i.test(text)) {
    intent = 'availability_inquiry';
    publicReply = `ধন্যবাদ ${input.customerName || 'গ্রাহক'}! আমাদের কাছে বিভিন্ন সাইজ ও কালার এভেইলেবল আছে। ইনবক্সে বিস্তারিত দেওয়া হলো।`;
    privateReply = `হ্যালো! আপনার পছন্দের পণ্যের সাইজ ও কালার অপশন জানতে ইনবক্স চেক করুন।`;
  } else if (/order|buy|kine|nebo|নিতে চাই|অর্ডার/i.test(lower) || /অর্ডার/i.test(text)) {
    intent = 'purchase_intent';
    publicReply = `অর্ডার করতে চাইলে আমাদের ওয়েবসাইট ভিজিট করুন অথবা ইনবক্সে আপনার ফোন নম্বর ও ঠিকানা পাঠান!`;
    privateReply = `আসসালামু আলাইকুম! আপনার অর্ডার কনফার্ম করতে আপনার পূর্ণ ঠিকানা ও ফোন নম্বর দিন।`;
  } else {
    publicReply = `আসসালামু আলাইকুম ${input.customerName || ''}! আপনার কমেন্টের জন্য ধন্যবাদ। বিস্তারিত জানতে ইনবক্স চেক করুন।`;
  }

  const existing = await db.get('SELECT id FROM facebook_comment_automations WHERE comment_id = ?', input.commentId);
  if (!existing) {
    await db.run(
      `INSERT INTO facebook_comment_automations (social_page_id, post_id, comment_id, customer_name, customer_id, comment_text, intent, public_reply_text, private_reply_text, public_sent, private_sent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
      input.socialPageId || null,
      input.postId,
      input.commentId,
      input.customerName,
      input.customerId || '',
      text,
      intent,
      publicReply,
      privateReply
    );
  }

  await logIntegrationEvent({
    category: 'ai',
    provider: 'facebook-comments',
    level: 'info',
    eventType: 'comment_automated_reply',
    referenceId: input.commentId,
    message: `Automated comment reply generated for intent "${intent}" (Customer: ${input.customerName})`,
  });

  return { ok: true, publicReply, privateReply };
}

export async function dispatchCourierTrackingNotification(input: {
  orderId: number;
  orderNumber: string;
  courierCode: string;
  eventStatus: string;
  customerPhone: string;
  trackingLink?: string;
}): Promise<{ sent: boolean; message: string }> {
  const dedupHash = cryptoHash(`${input.orderId}:${input.eventStatus}:${input.courierCode}`);
  const existing = await db.get('SELECT id FROM notification_delivery_logs WHERE dedup_hash = ?', dedupHash);
  if (existing) {
    return { sent: false, message: 'Notification already dispatched for this status.' };
  }

  let statusMsgBn = 'আপডেট হয়েছে';
  const st = input.eventStatus.toLowerCase();
  if (st.includes('confirm')) statusMsgBn = 'কনফার্ম করা হয়েছে';
  else if (st.includes('book')) statusMsgBn = 'কুরিয়ারে বুকিং করা হয়েছে';
  else if (st.includes('pickup') || st.includes('picked')) statusMsgBn = 'কুরিয়ার পিকআপ করেছে';
  else if (st.includes('transit')) statusMsgBn = 'পথে রয়েছে (In Transit)';
  else if (st.includes('out_for_delivery') || st.includes('out')) statusMsgBn = 'আপনার এলাকার ডেলিভারিম্যানের কাছে রয়েছে';
  else if (st.includes('deliver')) statusMsgBn = 'সফলভাবে ডেলিভারি সম্পন্ন হয়েছে';
  else if (st.includes('return')) statusMsgBn = 'রিটার্ন প্রসেস করা হয়েছে';

  const msg = `NEXORA Order #${input.orderNumber}: আপনার পার্সেল স্ট্যাটাস এখন "${statusMsgBn}". ${input.trackingLink ? `ট্র্যাকিং লিংক: ${input.trackingLink}` : ''}`;

  await db.run(
    `INSERT INTO notification_delivery_logs (order_id, order_number, courier_code, event_status, channel, message_text, dedup_hash)
     VALUES (?, ?, ?, ?, 'sms', ?, ?)`,
    input.orderId,
    input.orderNumber,
    input.courierCode,
    input.eventStatus,
    msg,
    dedupHash
  );

  await logIntegrationEvent({
    category: 'courier',
    provider: input.courierCode,
    level: 'info',
    eventType: 'tracking_notification_sent',
    referenceId: input.orderNumber,
    message: `Dispatched courier status notification for order #${input.orderNumber} (${input.eventStatus})`,
  });

  return { sent: true, message: msg };
}

export async function scheduleOrRunCustomerFollowup(input: {
  conversationId: number;
  customerId?: number | null;
  customerPhone?: string;
  triggerReason?: string;
  channel?: string;
}): Promise<{ scheduled: boolean; message: string }> {
  const reason = input.triggerReason || 'price_inquiry';
  const msg = 'আসসালামু আলাইকুম! আপনি যে পণ্যটি সম্পর্কে জানতে চেয়েছিলেন, সেটি নিয়ে আরও কিছু জানতে চাইলে আমরা সাহায্য করতে পারি। আগ্রহী থাকলে জানাবেন।';

  const activeConv = await db.get<{ ai_enabled: number }>('SELECT ai_enabled FROM conversations WHERE id = ?', input.conversationId);
  if (activeConv && activeConv.ai_enabled === 0) {
    return { scheduled: false, message: 'AI is paused (human takeover active) for this conversation.' };
  }

  await db.run(
    `INSERT INTO customer_followups (conversation_id, customer_id, customer_phone, trigger_reason, message_text, channel, status, scheduled_at, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, 'sent', datetime('now'), datetime('now'))`,
    input.conversationId,
    input.customerId || null,
    input.customerPhone || '',
    reason,
    msg,
    input.channel || 'website'
  );

  await db.run(
    `INSERT INTO conversation_messages (conversation_id, channel, sender_type, sender_name, message_type, body)
     VALUES (?, ?, 'ai', 'NEXORA AI Sales Assistant', 'text', ?)`,
    input.conversationId,
    input.channel || 'website',
    msg
  );

  await logIntegrationEvent({
    category: 'ai',
    provider: 'followup-engine',
    level: 'info',
    eventType: 'customer_followup_sent',
    referenceId: String(input.conversationId),
    message: `Sent polite automated follow-up for reason "${reason}" on conversation #${input.conversationId}`,
  });

  return { scheduled: true, message: msg };
}

function cryptoHash(str: string): string {
  return crypto.createHash('sha256').update(str).digest('hex');
}
