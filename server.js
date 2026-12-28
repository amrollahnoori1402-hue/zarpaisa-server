const cors = (origin) => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin"
});
const reply = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: {"Content-Type":"application/json; charset=utf-8", ...headers}
});
const cookie = (value, maxAge=60*60*24*14) =>
  `nv_session=${value}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${maxAge}`;
const randomToken = (n=32) => {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map(x=>x.toString(16).padStart(2,"0")).join("");
};
async function passwordHash(password, salt=randomToken(16)) {
  const key = await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2",salt:new TextEncoder().encode(salt),iterations:210000,hash:"SHA-256"},key,256);
  return {salt,hash:[...new Uint8Array(bits)].map(x=>x.toString(16).padStart(2,"0")).join("")};
}
async function verifyPassword(password,salt,expected) {
  const got=await passwordHash(password,salt);
  return got.hash===expected;
}
function getCookie(request,name) {
  const raw=request.headers.get("Cookie")||"";
  const m=raw.match(new RegExp("(?:^|; )"+name+"=([^;]*)"));
  return m?m[1]:"";
}
async function currentUser(request,env) {
  const token=getCookie(request,"nv_session");
  if(!token) return null;
  return await env.DB.prepare(`SELECT u.id,u.name,u.email,u.phone,u.status,u.created_at,u.profile_photo_key
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>?`).bind(await sha(token),Date.now()).first();
}
async function sha(v) {
  const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v));
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function sendTelegram(env,method,payload) {
  if(!env.BOT_TOKEN) throw new Error("Telegram bot is not configured");
  const r=await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)
  });
  const d=await r.json().catch(()=>({ok:false}));
  if(!r.ok||!d.ok) throw new Error("Telegram request failed");
  return d;
}
async function adminNotify(env,text,markup) {
  if(!env.ADMIN_CHAT_ID) return;
  await sendTelegram(env,"sendMessage",{chat_id:env.ADMIN_CHAT_ID,text, ...(markup?{reply_markup:markup}:{})});
}
async function adminNotifyPhoto(env,key,caption,markup) {
  if(!env.ADMIN_CHAT_ID || !env.KYC_BUCKET || !key) return false;
  const obj=await env.KYC_BUCKET.get(key); if(!obj) return false;
  const form=new FormData(); form.set("chat_id",String(env.ADMIN_CHAT_ID));
  form.set("caption",caption.slice(0,1000));
  form.set("photo",new File([await obj.arrayBuffer()],"user-photo.jpg",{type:obj.httpMetadata?.contentType||"image/jpeg"}));
  if(markup) form.set("reply_markup",JSON.stringify(markup));
  const r=await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`,{method:"POST",body:form});
  const d=await r.json().catch(()=>({ok:false})); if(!r.ok||!d.ok) throw new Error("Telegram photo failed");
  return d.result?.message_id||true;
}
async function saveImage(bucket,file,key) {
  if(!(file instanceof File) || !file.size) return null;
  if(file.size>5*1024*1024 || !["image/jpeg","image/png","image/webp"].includes(file.type)) throw new Error("تصویر باید JPG، PNG یا WEBP و حداکثر ۵ مگابایت باشد.");
  await bucket.put(key,file.stream(),{httpMetadata:{contentType:file.type}}); return key;
}
async function requireUser(request,env) {
  const user=await currentUser(request,env);
  return user;
}
export default {
 async fetch(request,env) {
  const url=new URL(request.url), origin=request.headers.get("Origin")||"";
  const allowed=env.SITE_ORIGIN||"";
  if(request.method==="OPTIONS") {
    if(!allowed||origin!==allowed) return new Response(null,{status:403});
    return new Response(null,{status:204,headers:cors(allowed)});
  }
  const headers=allowed&&origin===allowed?cors(allowed):{};
  const path=url.pathname;
  try {
   if(request.method==="GET"&&(path==="/"||path==="/health")) return reply({ok:true,service:"NEXVANTA API"},200,headers);
   if(path==="/telegram"&&request.method==="POST") {
    const secret=request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if(env.WEBHOOK_SECRET&&secret!==env.WEBHOOK_SECRET) return reply({error:"Unauthorized"},401);
    const update=await request.json().catch(()=>({}));
    const cb=update.callback_query;
    if(cb?.data?.startsWith("member:") || cb?.data?.startsWith("kyc:")) {
      if(String(cb.from?.id)!==String(env.ADMIN_TELEGRAM_USER_ID||"")) {
        await sendTelegram(env,"answerCallbackQuery",{callback_query_id:cb.id,text:"دسترسی ندارید."});
        return reply({ok:true});
      }
      const [kind,decision,recordId]=cb.data.split(":");
      const status=decision==="approve"?"approved":"rejected";
      const now=Date.now();
      if(kind==="member") {
        await env.DB.prepare("UPDATE users SET status=?,updated_at=? WHERE id=? AND status='pending'").bind(status,now,recordId).run();
        await env.DB.prepare("INSERT INTO notifications (user_id,title,message,created_at) VALUES (?,?,?,?)")
         .bind(recordId,"وضعیت عضویت",status==="approved"?"عضویت شما تأیید شد.":"درخواست عضویت شما رد شد.",now).run();
      } else {
        const submission=await env.DB.prepare("SELECT user_id FROM kyc_submissions WHERE id=? AND status='pending'").bind(recordId).first();
        if(submission) {
          await env.DB.prepare("UPDATE kyc_submissions SET status=? WHERE id=? AND status='pending'").bind(status,recordId).run();
          await env.DB.prepare("INSERT INTO notifications (user_id,title,message,created_at) VALUES (?,?,?,?)")
           .bind(submission.user_id,"وضعیت احراز هویت",status==="approved"?"مدارک احراز هویت شما تأیید شد.":"مدارک احراز هویت شما تأیید نشد.",now).run();
        }
      }
      await sendTelegram(env,"answerCallbackQuery",{callback_query_id:cb.id,text:"ثبت شد."});
      await sendTelegram(env,"editMessageReplyMarkup",{chat_id:cb.message.chat.id,message_id:cb.message.message_id,reply_markup:{inline_keyboard:[]}});
      return reply({ok:true});
    }
    const msg=update.message;
    // Admin replies directly to the bot's forwarded support notification in the private admin chat.
    if(msg?.reply_to_message && (msg.text || msg.caption)) {
      if(String(msg.chat?.id)!==String(env.ADMIN_CHAT_ID||"") || String(msg.from?.id)!==String(env.ADMIN_TELEGRAM_USER_ID||"")) {
        return reply({ok:true});
      }
      const originalMessageId=msg.reply_to_message.message_id;
      const support=await env.DB.prepare(
        "SELECT id,user_id FROM support_messages WHERE telegram_message_id=? AND sender='user'"
      ).bind(originalMessageId).first();
      if(support) {
        const answer=String(msg.text||msg.caption||"").trim();
        if(answer && answer.length<=4000) {
          const now=Date.now();
          await env.DB.prepare("INSERT INTO support_messages(user_id,sender,message,created_at) VALUES(?,?,?,?)")
            .bind(support.user_id,"admin",answer,now).run();
          await env.DB.prepare("INSERT INTO notifications(user_id,title,message,created_at) VALUES(?,?,?,?)")
            .bind(support.user_id,"پاسخ پشتیبانی",answer,now).run();
          await sendTelegram(env,"sendMessage",{chat_id:msg.chat.id,text:"پاسخ شما در گفت‌وگوی پشتیبانی کاربر ثبت شد."});
        }
      }
      return reply({ok:true});
    }
    if(msg?.text?.startsWith("/start")) await sendTelegram(env,"sendMessage",{chat_id:msg.chat.id,text:"ربات مدیریت نکس‌وانتا فعال است. برای پاسخ به پیام پشتیبانی، روی پیام دریافتی Reply بزنید و پاسخ را ارسال کنید."});
    return reply({ok:true});
   }
   if(!allowed||origin!==allowed) return reply({error:"Origin not allowed"},403);
   if(path==="/auth/register"&&request.method==="POST") {
    const fd=await request.formData();
    const name=String(fd.get("name")||"").trim(),phone=String(fd.get("phone")||"").trim(),email=String(fd.get("email")||"").trim().toLowerCase(),password=String(fd.get("password")||"");
    if(name.length<2||phone.length<5||email.length>150||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||password.length<8) return reply({error:"اطلاعات ثبت‌نام معتبر نیست."},400,headers);
    const exists=await env.DB.prepare("SELECT id FROM users WHERE email=? OR phone=?").bind(email,phone).first();
    if(exists) return reply({error:"این ایمیل یا شماره تلفن قبلاً ثبت شده است."},409,headers);
    const id=randomToken(16),pw=await passwordHash(password),now=Date.now();
    const profilePhoto=fd.get("profilePhoto"); let profileKey=null;
    if(profilePhoto instanceof File && profilePhoto.size){ if(!env.KYC_BUCKET) return reply({error:"ذخیره امن عکس پروفایل هنوز تنظیم نشده است."},503,headers); profileKey=await saveImage(env.KYC_BUCKET,profilePhoto,`profiles/${id}/avatar`); }
    await env.DB.prepare(`INSERT INTO users(id,name,email,phone,password_salt,password_hash,status,created_at,updated_at,profile_photo_key)
      VALUES(?,?,?,?,?,?,'pending',?,?,?)`).bind(id,name,email,phone,pw.salt,pw.hash,now,now,profileKey).run();
    await env.DB.prepare("INSERT INTO notifications(user_id,title,message,created_at) VALUES(?,?,?,?)")
      .bind(id,"ثبت‌نام دریافت شد","درخواست عضویت شما در انتظار بررسی مدیر است.",now).run();
    const membershipButtons={inline_keyboard:[[{text:"تأیید عضویت",callback_data:`member:approve:${id}`},{text:"رد عضویت",callback_data:`member:reject:${id}`}]]};
    const registrationCaption=`درخواست عضویت جدید نکس‌وانتا\nنام: ${name}\nایمیل: ${email}\nتلفن: ${phone}\nشناسه: ${id}`;
    if(profileKey && env.ADMIN_CHAT_ID && env.BOT_TOKEN){ const photoMsg=await adminNotifyPhoto(env,profileKey,registrationCaption); if(photoMsg && typeof photoMsg==="number") await sendTelegram(env,"editMessageReplyMarkup",{chat_id:env.ADMIN_CHAT_ID,message_id:photoMsg,reply_markup:membershipButtons}); else await adminNotify(env,registrationCaption,membershipButtons); }
    else await adminNotify(env,registrationCaption,membershipButtons);
    return reply({ok:true,status:"pending"},201,headers);
   }
   if(path==="/auth/login"&&request.method==="POST") {
    const fd=await request.formData(),identity=String(fd.get("identity")||"").trim().toLowerCase(),password=String(fd.get("password")||"");
    const user=await env.DB.prepare("SELECT * FROM users WHERE lower(email)=? OR phone=?").bind(identity,identity).first();
    if(!user||!(await verifyPassword(password,user.password_salt,user.password_hash))) return reply({error:"ایمیل/شماره یا رمز عبور درست نیست."},401,headers);
    if(user.status==="rejected") return reply({error:"درخواست عضویت شما رد شده است؛ با پشتیبانی تماس بگیرید."},403,headers);
    const token=randomToken(32),now=Date.now();
    await env.DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
      .bind(await sha(token),user.id,now+14*86400000,now).run();
    return reply({ok:true,user:{id:user.id,name:user.name,status:user.status,hasProfilePhoto:!!user.profile_photo_key}},200,{...headers,"Set-Cookie":cookie(token)});
   }
   if(path==="/logout"&&request.method==="POST") {
    const token=getCookie(request,"nv_session");
    if(token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha(token)).run();
    return reply({ok:true},200,{...headers,"Set-Cookie":cookie("",0)});
   }
   const user=await requireUser(request,env);
   if(path==="/me"&&request.method==="GET") {
    if(!user) return reply({user:null},200,headers);
    const kyc=await env.DB.prepare("SELECT status FROM kyc_submissions WHERE user_id=? ORDER BY created_at DESC LIMIT 1").bind(user.id).first();
    return reply({user:{id:user.id,name:user.name,email:user.email,phone:user.phone,status:user.status,createdAt:user.created_at,hasProfilePhoto:!!user.profile_photo_key,kycStatus:kyc?.status||"not_submitted"}},200,headers);
   }
   if(path==="/me/avatar"&&request.method==="GET") {
    if(!user || !user.profile_photo_key || !env.KYC_BUCKET) return new Response(null,{status:404,headers});
    const obj=await env.KYC_BUCKET.get(user.profile_photo_key); if(!obj) return new Response(null,{status:404,headers});
    return new Response(obj.body,{status:200,headers:{...headers,"Content-Type":obj.httpMetadata?.contentType||"image/jpeg","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
   }
   if(!user) return reply({error:"ابتدا وارد حساب شوید."},401,headers);
   if(path==="/notifications"&&request.method==="GET") {
    const rows=await env.DB.prepare("SELECT id,title,message,created_at AS createdAt,read_at AS readAt FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50").bind(user.id).all();
    const unread=await env.DB.prepare("SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND read_at IS NULL").bind(user.id).first();
    return reply({notifications:rows.results||[],unreadCount:Number(unread?.count||0)},200,headers);
   }
   if(path==="/points"&&request.method==="GET") {
    const rows=await env.DB.prepare("SELECT points,reason AS title,created_at AS date FROM points WHERE user_id=? ORDER BY id DESC LIMIT 50").bind(user.id).all();
    const total=(rows.results||[]).reduce((a,x)=>a+Number(x.points||0),0);
    return reply({total,history:rows.results||[]},200,headers);
   }
   if(path==="/support/messages"&&request.method==="GET") {
    const rows=await env.DB.prepare("SELECT sender,message,created_at AS createdAt FROM support_messages WHERE user_id=? ORDER BY id ASC LIMIT 200").bind(user.id).all();
    return reply({messages:rows.results||[]},200,headers);
   }
   if(path==="/support/messages"&&request.method==="POST") {
    const fd=await request.formData(),message=String(fd.get("message")||"").trim(),photo=fd.get("photo");
    if(!message&&!photo) return reply({error:"پیام خالی است."},400,headers);
    if(message.length>4000) return reply({error:"پیام بیش از حد طولانی است."},400,headers);
    const now=Date.now();
    const inserted=await env.DB.prepare("INSERT INTO support_messages(user_id,sender,message,created_at) VALUES(?,?,?,?)")
      .bind(user.id,"user",message,now).run();
    const supportId=inserted.meta?.last_row_id; let attachmentKey=null;
    if(photo instanceof File && photo.size){ if(!env.KYC_BUCKET) return reply({error:"ذخیره امن پیوست‌ها هنوز تنظیم نشده است."},503,headers); attachmentKey=await saveImage(env.KYC_BUCKET,photo,`support/${user.id}/${supportId}`); }
    let telegramMessageId=null;
    if(env.ADMIN_CHAT_ID && env.BOT_TOKEN) {
      const caption=`پیام پشتیبانی نکس‌وانتا\nکاربر: ${user.name}\nشناسه کاربر: ${user.id}\nشناسه پیام: ${supportId}\n\n${message||"(فقط پیوست)"}`;
      if(user.profile_photo_key) await adminNotifyPhoto(env,user.profile_photo_key,`عکس پروفایل کاربر پشتیبانی\nنام: ${user.name}\nشناسه: ${user.id}`);
      if(attachmentKey) await adminNotifyPhoto(env,attachmentKey,`پیوست پیام پشتیبانی کاربر ${user.name}`);
      telegramMessageId=(await sendTelegram(env,"sendMessage",{chat_id:env.ADMIN_CHAT_ID,text:caption})).result?.message_id;
      if(telegramMessageId && supportId) await env.DB.prepare("UPDATE support_messages SET telegram_message_id=? WHERE id=?").bind(telegramMessageId,supportId).run();
    }
    return reply({ok:true},201,headers);
   }
   if(path==="/feedback"&&request.method==="POST") {
    const fd=await request.formData(),message=String(fd.get("message")||"").trim();
    if(message.length<2||message.length>3000) return reply({error:"نظر باید بین ۲ تا ۳۰۰۰ حرف باشد."},400,headers);
    const now=Date.now();
    await env.DB.prepare("INSERT INTO feedback(user_id,message,created_at) VALUES(?,?,?)").bind(user.id,message,now).run();
    const caption=`نظر جدید در نکس‌وانتا\nکاربر: ${user.name}\nشناسه: ${user.id}\n\n${message}`;
    if(user.profile_photo_key) await adminNotifyPhoto(env,user.profile_photo_key,caption); else await adminNotify(env,caption);
    return reply({ok:true},201,headers);
   }
   if(path==="/kyc"&&request.method==="POST") {
    if(user.status!=="approved") return reply({error:"ابتدا باید عضویت شما تأیید شود."},403,headers);
    if(!env.KYC_BUCKET) return reply({error:"فضای امن مدارک هنوز تنظیم نشده است."},503,headers);
    const fd=await request.formData(),legalName=String(fd.get("legalName")||"").trim(),docNo=String(fd.get("documentNumber")||"").trim();
    const front=fd.get("documentFront"),back=fd.get("documentBack");
    if(!legalName||!docNo||!(front instanceof File)||!(back instanceof File)) return reply({error:"اطلاعات و هر دو تصویر مدرک لازم است."},400,headers);
    if(front.size>5*1024*1024||back.size>5*1024*1024||![front.type,back.type].every(t=>["image/jpeg","image/png","image/webp"].includes(t))) return reply({error:"هر تصویر باید JPG، PNG یا WEBP و حداکثر ۵ مگابایت باشد."},400,headers);
    const id=randomToken(12),key1=`kyc/${user.id}/${id}-front`,key2=`kyc/${user.id}/${id}-back`;
    await env.KYC_BUCKET.put(key1,front.stream(),{httpMetadata:{contentType:front.type}});
    await env.KYC_BUCKET.put(key2,back.stream(),{httpMetadata:{contentType:back.type}});
    await env.DB.prepare("INSERT INTO kyc_submissions(id,user_id,legal_name,document_number,front_key,back_key,status,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .bind(id,user.id,legalName,docNo,key1,key2,"pending",Date.now()).run();
    const kycCaption=`درخواست احراز هویت نکس‌وانتا\nکاربر: ${user.name}\nشناسه کاربر: ${user.id}\nنام مطابق مدرک: ${legalName}\nشماره مدرک: ${docNo}\nشناسه پرونده: ${id}`;
    const kycButtons={inline_keyboard:[[{text:"تأیید احراز هویت",callback_data:`kyc:approve:${id}`},{text:"رد احراز هویت",callback_data:`kyc:reject:${id}`}]]};
    if(env.ADMIN_CHAT_ID && env.BOT_TOKEN) {
      await adminNotifyPhoto(env,key1,kycCaption,kycButtons);
      await adminNotifyPhoto(env,key2,`پشت مدرک هویتی کاربر ${user.name}`);
    } else {
      await adminNotify(env,kycCaption);
    }
    return reply({ok:true,status:"pending"},201,headers);
   }
   if(path.startsWith("/requests/")&&request.method==="POST") {
    if(user.status!=="approved") return reply({error:"این خدمت پس از تأیید عضویت فعال می‌شود."},403,headers);
    const type=path.split("/").pop();
    if(!["deposit","transfer","convert"].includes(type)) return reply({error:"نوع درخواست نامعتبر است."},404,headers);
    const fd=await request.formData(),amount=Number(fd.get("amount")||0),recipient=String(fd.get("recipient")||"").trim(),note=String(fd.get("note")||"").trim();
    if(!Number.isFinite(amount)||amount<=0) return reply({error:"مبلغ معتبر وارد کنید."},400,headers);
    const id=randomToken(12),now=Date.now();
    await env.DB.prepare("INSERT INTO requests(id,user_id,type,amount,recipient,note,status,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .bind(id,user.id,type,amount,recipient,note,"pending",now).run();
    await adminNotify(env,`درخواست مالی جدید (${type})\nکاربر: ${user.name}\nمبلغ: ${amount}\nگیرنده: ${recipient}\nشناسه: ${id}\nوضعیت: در انتظار بررسی`);
    return reply({ok:true,id,status:"pending"},201,headers);
   }
   return reply({error:"Not found"},404,headers);
  } catch(err) {
   return reply({error:"خطای داخلی سرور؛ لطفاً بعداً دوباره تلاش کنید."},500,headers);
  }
 }
};
