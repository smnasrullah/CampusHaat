"""Text of security emails, and of notification emails / push, Bangla and English.

Emails follow the user's language. Bangla text needs a native review (same roadmap item as the UI strings).
"""
from __future__ import annotations

_SIGN = {"en": "\n\n— CampusHaat security", "bn": "\n\n— CampusHaat নিরাপত্তা"}

EMAIL: dict[str, dict[str, tuple[str, str]]] = {
    "reg_already": {
        "en": ("Someone tried to sign up with your email", "Someone tried to create a CampusHaat account with this email address, but you already have one.\n\nIf it was you, log in instead: {login}\nIf it was not you, you can ignore this email. Your account was not changed."),
        "bn": ("কেউ আপনার ইমেইল দিয়ে নিবন্ধনের চেষ্টা করেছে", "কেউ এই ইমেইল দিয়ে CampusHaat অ্যাকাউন্ট খোলার চেষ্টা করেছে, কিন্তু আপনার আগে থেকেই অ্যাকাউন্ট আছে।\n\nআপনি হলে লগইন করুন: {login}\nআপনি না হলে এই ইমেইল উপেক্ষা করুন। আপনার অ্যাকাউন্টে কোনো পরিবর্তন হয়নি।"),
    },
    "recovery_verify": {
        "en": ("Account recovery requested", "Someone asked to recover your CampusHaat account because the authenticator app was lost.\n\nIf it was you, open this link (valid 1 hour). You will also need your NID number and your password:\n\n{link}\n\nIf it was NOT you, ignore this email and consider changing your password."),
        "bn": ("অ্যাকাউন্ট পুনরুদ্ধারের অনুরোধ", "অথেনটিকেটর অ্যাপ হারানোর কারণে কেউ আপনার CampusHaat অ্যাকাউন্ট পুনরুদ্ধারের অনুরোধ করেছে।\n\nআপনি হলে এই লিংকটি খুলুন (১ ঘণ্টা কার্যকর)। সাথে আপনার NID নম্বর ও পাসওয়ার্ড লাগবে:\n\n{link}\n\nআপনি না হলে এই ইমেইল উপেক্ষা করুন এবং পাসওয়ার্ড বদলানোর কথা ভাবুন।"),
    },
    "recovery_unavailable": {
        "en": ("Account recovery is not available yet", "Someone asked to recover your CampusHaat account. Self-service recovery needs an NID that an admin has already verified, and your account does not have one yet.\n\nIf you still have a backup code, log in with it. Otherwise contact support. If this was not you, ignore this email."),
        "bn": ("অ্যাকাউন্ট পুনরুদ্ধার এখনো সম্ভব নয়", "কেউ আপনার CampusHaat অ্যাকাউন্ট পুনরুদ্ধারের অনুরোধ করেছে। নিজে নিজে পুনরুদ্ধারের জন্য অ্যাডমিন-যাচাইকৃত NID লাগে, যা আপনার অ্যাকাউন্টে এখনো নেই।\n\nব্যাকআপ কোড থাকলে তা দিয়ে লগইন করুন, নইলে সাপোর্টে যোগাযোগ করুন। আপনি না হলে এই ইমেইল উপেক্ষা করুন।"),
    },
    "recovery_approved": {
        "en": ("Account recovery approved — usable after {usable_after}", "An admin approved the recovery of your CampusHaat account. For your safety it can be completed only after {usable_after} (UTC).\n\nThen open this link to set up a new authenticator:\n{complete}\n\nIF THIS WAS NOT YOU, cancel it now. Cancelling also logs out every device:\n{cancel}"),
        "bn": ("অ্যাকাউন্ট পুনরুদ্ধার অনুমোদিত — {usable_after}-এর পরে ব্যবহারযোগ্য", "অ্যাডমিন আপনার CampusHaat অ্যাকাউন্ট পুনরুদ্ধার অনুমোদন করেছেন। নিরাপত্তার জন্য এটি {usable_after} (UTC)-এর পরে সম্পন্ন করা যাবে।\n\nতখন নতুন অথেনটিকেটর সেট করতে এই লিংকটি খুলুন:\n{complete}\n\nআপনি না হলে এখনই বাতিল করুন। বাতিল করলে সব ডিভাইস থেকে লগআউট হবে:\n{cancel}"),
    },
    # Gmail OTP off: warnings only. No token, no link that moves the recovery forward; ctx: login (the sign-in page)
    "recovery_submitted_notice": {
        "en": ("Account recovery requested — waiting for review", "Someone passed the checks to recover your CampusHaat account (lost authenticator) and the request is waiting for an admin.\n\nIf this was NOT you, sign in now, change your password and contact support: {login}\n\nIf it was you, nothing to do: we will tell you when an admin has decided."),
        "bn": ("অ্যাকাউন্ট পুনরুদ্ধারের অনুরোধ — পর্যালোচনার অপেক্ষায়", "কেউ আপনার CampusHaat অ্যাকাউন্ট পুনরুদ্ধারের (অথেনটিকেটর হারানো) যাচাই পার করেছে এবং অনুরোধটি অ্যাডমিনের অপেক্ষায় আছে।\n\nআপনি না হলে এখনই লগইন করুন, পাসওয়ার্ড বদলান এবং সাপোর্টে যোগাযোগ করুন: {login}\n\nআপনি হলে কিছু করতে হবে না: অ্যাডমিন সিদ্ধান্ত নিলে আমরা জানাব।"),
    },
    "recovery_approved_notice": {
        "en": ("Account recovery approved — usable after {usable_after}", "An admin approved the recovery of your CampusHaat account. It can be completed after {usable_after} (UTC).\n\nIF THIS WAS NOT YOU, sign in now and cancel it from the notice in the app, then change your password: {login}"),
        "bn": ("অ্যাকাউন্ট পুনরুদ্ধার অনুমোদিত — {usable_after}-এর পরে ব্যবহারযোগ্য", "অ্যাডমিন আপনার CampusHaat অ্যাকাউন্ট পুনরুদ্ধার অনুমোদন করেছেন। এটি {usable_after} (UTC)-এর পরে সম্পন্ন করা যাবে।\n\nআপনি না হলে এখনই লগইন করে অ্যাপের নোটিশ থেকে এটি বাতিল করুন, তারপর পাসওয়ার্ড বদলান: {login}"),
    },
    "recovery_rejected": {
        "en": ("Account recovery rejected", "An admin rejected the request to recover your CampusHaat account. Nothing was changed. Contact support if you think this is a mistake."),
        "bn": ("অ্যাকাউন্ট পুনরুদ্ধার বাতিল", "অ্যাডমিন আপনার CampusHaat অ্যাকাউন্ট পুনরুদ্ধারের অনুরোধ প্রত্যাখ্যান করেছেন। কিছুই বদলানো হয়নি। ভুল মনে হলে সাপোর্টে যোগাযোগ করুন।"),
    },
    "recovery_cancelled": {
        "en": ("Account recovery cancelled", "The recovery of your CampusHaat account was cancelled. Your devices were logged out, except the one you cancelled it on if you were signed in there. An admin will review what happened."),
        "bn": ("অ্যাকাউন্ট পুনরুদ্ধার বাতিল হয়েছে", "আপনার CampusHaat অ্যাকাউন্টের পুনরুদ্ধার বাতিল করা হয়েছে। আপনার ডিভাইসগুলো থেকে লগআউট করা হয়েছে, তবে যে ডিভাইসে লগইন অবস্থায় আপনি বাতিল করেছেন সেটি ছাড়া। অ্যাডমিন বিষয়টি দেখবেন।"),
    },
    "totp_reenrolled": {
        "en": ("New authenticator set up", "A new authenticator app was set up for your CampusHaat account at {when} (UTC). The old one and all old backup codes no longer work, and every other device was logged out.\n\nIf this was not you, contact support immediately."),
        "bn": ("নতুন অথেনটিকেটর সেট করা হয়েছে", "{when} (UTC)-এ আপনার CampusHaat অ্যাকাউন্টে নতুন অথেনটিকেটর অ্যাপ সেট করা হয়েছে। পুরনোটি ও পুরনো ব্যাকআপ কোডগুলো আর কাজ করবে না, এবং অন্য সব ডিভাইস থেকে লগআউট করা হয়েছে।\n\nআপনি না হলে এখনই সাপোর্টে যোগাযোগ করুন।"),
    },
    # ctx: method (a label from METHOD_LABEL in the same language), when
    "method_added": {
        "en": ("A verification method was added", "{method} was added to your CampusHaat account at {when} (UTC). You can now use it to log in, reset your password and confirm sensitive actions.\n\nIf this was not you, change your password and contact support immediately."),
        "bn": ("নতুন যাচাই পদ্ধতি যোগ করা হয়েছে", "{when} (UTC)-এ আপনার CampusHaat অ্যাকাউন্টে {method} যোগ করা হয়েছে। এখন থেকে লগইন, পাসওয়ার্ড রিসেট ও গুরুত্বপূর্ণ কাজ নিশ্চিত করতে এটি ব্যবহার করতে পারবেন।\n\nআপনি না হলে এখনই পাসওয়ার্ড বদলান এবং সাপোর্টে যোগাযোগ করুন।"),
    },
    "method_removed": {
        "en": ("A verification method was removed", "{method} was removed from your CampusHaat account at {when} (UTC) and every other device was logged out. It no longer works for logging in or for confirming actions.\n\nIf this was not you, change your password and contact support immediately."),
        "bn": ("একটি যাচাই পদ্ধতি সরানো হয়েছে", "{when} (UTC)-এ আপনার CampusHaat অ্যাকাউন্ট থেকে {method} সরানো হয়েছে এবং অন্য সব ডিভাইস থেকে লগআউট করা হয়েছে। লগইন বা কোনো কাজ নিশ্চিত করতে এটি আর কাজ করবে না।\n\nআপনি না হলে এখনই পাসওয়ার্ড বদলান এবং সাপোর্টে যোগাযোগ করুন।"),
    },
    # ctx: when. An admin cleared every method after checking the owner's NID (lost phone and backup codes).
    "methods_reset": {
        "en": ("Your verification methods were reset", "At your request, an admin removed every verification method from your CampusHaat account at {when} (UTC): the authenticator app, codes by email and all backup codes. Every device was logged out.\n\nLog in with your password to set up a new method.\n\nIf you did not ask for this, change your password and contact support immediately."),
        "bn": ("আপনার যাচাই পদ্ধতিগুলো রিসেট করা হয়েছে", "আপনার অনুরোধে {when} (UTC)-এ অ্যাডমিন আপনার CampusHaat অ্যাকাউন্ট থেকে সব যাচাই পদ্ধতি সরিয়ে দিয়েছেন: অথেনটিকেটর অ্যাপ, ইমেইলে কোড এবং সব ব্যাকআপ কোড। সব ডিভাইস থেকে লগআউট করা হয়েছে।\n\nনতুন পদ্ধতি সেট করতে পাসওয়ার্ড দিয়ে লগইন করুন।\n\nআপনি এটি না চেয়ে থাকলে এখনই পাসওয়ার্ড বদলান এবং সাপোর্টে যোগাযোগ করুন।"),
    },
    "password_changed": {
        "en": ("Your password was changed", "The password of your CampusHaat account was changed at {when} (UTC) and every device was logged out.\n\nIf this was not you, reset your password with your authenticator app and contact support."),
        "bn": ("আপনার পাসওয়ার্ড বদলানো হয়েছে", "{when} (UTC)-এ আপনার CampusHaat অ্যাকাউন্টের পাসওয়ার্ড বদলানো হয়েছে এবং সব ডিভাইস থেকে লগআউট করা হয়েছে।\n\nআপনি না হলে অথেনটিকেটর অ্যাপ দিয়ে পাসওয়ার্ড রিসেট করুন এবং সাপোর্টে যোগাযোগ করুন।"),
    },
    "new_device": {
        "en": ("New sign-in to your account", "Your CampusHaat account was signed in from a new device at {when} (UTC).\n\nDevice: {device}\nIP address: {ip}\n\nIf this was you, there is nothing to do. If not, open Settings → Sessions, log that device out and change your password: {sessions}"),
        "bn": ("আপনার অ্যাকাউন্টে নতুন লগইন", "{when} (UTC)-এ একটি নতুন ডিভাইস থেকে আপনার CampusHaat অ্যাকাউন্টে লগইন হয়েছে।\n\nডিভাইস: {device}\nআইপি ঠিকানা: {ip}\n\nআপনি হলে কিছু করার নেই। আপনি না হলে সেটিংস → সেশন খুলে ডিভাইসটি লগআউট করুন এবং পাসওয়ার্ড বদলান: {sessions}"),
    },
    # ctx: code, minutes, purpose_label (a short phrase in the same language, e.g. "sign-up"). The code is in the body only.
    "email_otp": {
        "en": ("Your CampusHaat verification code", "Your CampusHaat code for {purpose_label} is:\n\n{code}\n\nIt is valid for {minutes} minutes. Enter it on the CampusHaat page you came from.\n\nCampusHaat never asks for this code by phone, chat or message. Never share it with anyone. If you did not ask for it, ignore this email; nothing will change."),
        "bn": ("আপনার CampusHaat যাচাইকরণ কোড", "{purpose_label}-এর জন্য আপনার CampusHaat কোড:\n\n{code}\n\nকোডটি {minutes} মিনিট কার্যকর থাকবে। যে পেজ থেকে এসেছেন, সেখানে কোডটি লিখুন।\n\nCampusHaat কখনো ফোনে, চ্যাটে বা মেসেজে এই কোড চায় না। কাউকে কোডটি দেবেন না। আপনি না চেয়ে থাকলে এই ইমেইল উপেক্ষা করুন; কিছুই বদলাবে না।"),
    },
    # The result of an email claim goes to the claimant's own address (the one they proved with a code). One template per
    # outcome, because a format string cannot branch. ctx for approved: login (link). The account that was holding the
    # address gets only an in-app notice, never an email: it never proved the address.
    "email_claim_approved": {
        "en": ("Your email claim was approved", "An admin approved your claim to this email address. It was released from the unverified account that was using it, so you can now sign up with it: {login}\n\nIf you did not file this claim, contact support."),
        "bn": ("আপনার ইমেইল দাবি অনুমোদিত হয়েছে", "অ্যাডমিন এই ইমেইল ঠিকানার ওপর আপনার দাবি অনুমোদন করেছেন। ঠিকানাটি যে যাচাই-না-হওয়া অ্যাকাউন্টে ছিল, সেখান থেকে ছাড়িয়ে নেওয়া হয়েছে, তাই এখন এটি দিয়ে আপনি নিবন্ধন করতে পারবেন: {login}\n\nআপনি এই দাবি না করে থাকলে সাপোর্টে যোগাযোগ করুন।"),
    },
    "email_claim_rejected": {
        "en": ("Your email claim was not approved", "An admin reviewed your claim to this email address and could not approve it. Nothing was changed. Contact support if you think this is a mistake."),
        "bn": ("আপনার ইমেইল দাবি অনুমোদিত হয়নি", "অ্যাডমিন এই ইমেইল ঠিকানার ওপর আপনার দাবি পর্যালোচনা করেছেন, কিন্তু অনুমোদন করতে পারেননি। কিছুই বদলানো হয়নি। ভুল মনে হলে সাপোর্টে যোগাযোগ করুন।"),
    },
}


# What an email one-time code is for (the {purpose_label} of "email_otp"), per verification Purpose value.
OTP_PURPOSE: dict[str, dict[str, str]] = {
    "signup": {"en": "sign-up", "bn": "নিবন্ধন"},
    "login": {"en": "login", "bn": "লগইন"},
    "password_reset": {"en": "password reset", "bn": "পাসওয়ার্ড রিসেট"},
    "sensitive_action": {"en": "confirming a sensitive action", "bn": "নিরাপত্তা যাচাই"},
    "enrol": {"en": "adding a verification method", "bn": "নতুন যাচাই পদ্ধতি যোগ"},
    "email_claim": {"en": "claiming this email address", "bn": "ইমেইল ঠিকানা দাবি"},
}


# The name of a verification method in security emails ({method} of method_added / method_removed).
METHOD_LABEL: dict[str, dict[str, str]] = {
    "totp": {"en": "The authenticator app", "bn": "অথেনটিকেটর অ্যাপ"},
    "email_otp": {"en": "Codes by email (Gmail)", "bn": "ইমেইলে (Gmail) কোড"},
}


def method_label(key: str, lang: str) -> str:
    return METHOD_LABEL[key]["en" if lang == "en" else "bn"]


def otp_purpose_label(purpose: str, lang: str) -> str:
    return OTP_PURPOSE[purpose]["en" if lang == "en" else "bn"]


def email(name: str, lang: str, **ctx: object) -> tuple[str, str]:
    lang = lang if lang in ("bn", "en") else "bn"
    subject, body = EMAIL[name][lang]
    return subject.format(**ctx), body.format(**ctx) + _SIGN[lang]


# ------------------------------------------------------------- notifications
# (title, body) per notification kind: the push shows both; the email uses the title as subject. No PII, no message text.
NOTIFY: dict[str, dict[str, tuple[str, str]]] = {
    "delivery_offer": {
        "en": ("New delivery offer — order {order_no}", "A delivery partner sent an offer for your order {order_no}. Compare the fee and time, then choose one."),
        "bn": ("নতুন ডেলিভারি অফার — অর্ডার {order_no}", "আপনার অর্ডার {order_no}-এর জন্য একজন ডেলিভারি পার্টনার অফার পাঠিয়েছেন। ফি ও সময় তুলনা করে বেছে নিন।"),
    },
    "offer_selected": {
        "en": ("Your offer was chosen — order {order_no}", "The buyer chose your delivery offer for order {order_no}. Wait until the fee is verified before collecting the item."),
        "bn": ("আপনার অফার নির্বাচিত হয়েছে — অর্ডার {order_no}", "অর্ডার {order_no}-এ ক্রেতা আপনার ডেলিভারি অফার বেছে নিয়েছেন। পণ্য নেওয়ার আগে ফি যাচাই হওয়া পর্যন্ত অপেক্ষা করুন।"),
    },
    "courier_request": {
        "en": ("New delivery request — order {order_no}", "A buyer is looking for a delivery partner in your area. Send your offer."),
        "bn": ("নতুন ডেলিভারি অনুরোধ — অর্ডার {order_no}", "আপনার এলাকায় একজন ক্রেতা ডেলিভারি পার্টনার খুঁজছেন। আপনার অফার পাঠান।"),
    },
    "pickup_ready": {
        "en": ("Go and collect — order {order_no}", "The delivery fee for order {order_no} is verified. The delivery is yours: collect the parcel."),
        "bn": ("পণ্য তুলে নিন — অর্ডার {order_no}", "অর্ডার {order_no}-এর ডেলিভারি ফি যাচাই হয়েছে। ডেলিভারিটি আপনার: পার্সেল তুলে নিন।"),
    },
    "fee_verified": {
        "en": ("Payment verified — order {order_no}", "The delivery payment for order {order_no} is verified and the courier is assigned."),
        "bn": ("পেমেন্ট যাচাই হয়েছে — অর্ডার {order_no}", "অর্ডার {order_no}-এর ডেলিভারি পেমেন্ট যাচাই হয়েছে এবং কুরিয়ার নিযুক্ত হয়েছে।"),
    },
    "order_delivered": {
        "en": ("Delivered — order {order_no}", "Order {order_no} is marked delivered. The buyer should check the item and confirm receipt, or open a dispute."),
        "bn": ("ডেলিভারি হয়েছে — অর্ডার {order_no}", "অর্ডার {order_no} ডেলিভারি হয়েছে বলে চিহ্নিত। ক্রেতা পণ্য দেখে প্রাপ্তি নিশ্চিত করুন, অথবা বিরোধ জানান।"),
    },
    "kyc_approved": {
        "en": ("Your NID is verified", "An admin verified your NID. You can now buy, sell, post and take jobs."),
        "bn": ("আপনার NID যাচাই হয়েছে", "অ্যাডমিন আপনার NID যাচাই করেছেন। এখন আপনি কেনাবেচা করতে এবং কাজ দিতে ও নিতে পারবেন।"),
    },
    "kyc_rejected": {
        "en": ("Your NID was not accepted", "An admin could not verify your NID, so the account is closed. Contact support if you think this is a mistake."),
        "bn": ("আপনার NID গৃহীত হয়নি", "অ্যাডমিন আপনার NID যাচাই করতে পারেননি, তাই অ্যাকাউন্টটি বন্ধ করা হয়েছে। ভুল মনে হলে সাপোর্টে যোগাযোগ করুন।"),
    },
    "job_invite": {
        "en": ("You were invited to a job post", "Someone invited you to look at a job post on CampusHaat. Open it to read the details and send a proposal."),
        "bn": ("আপনাকে একটি কাজের পোস্টে আমন্ত্রণ জানানো হয়েছে", "CampusHaat-এ কেউ আপনাকে একটি কাজের পোস্ট দেখতে আমন্ত্রণ জানিয়েছেন। বিস্তারিত পড়ে প্রস্তাব পাঠাতে পোস্টটি খুলুন।"),
    },
    "message_digest": {
        "en": ("You have unread messages", "Unread messages: {count}. Conversations: {conversations}."),
        "bn": ("আপনার অপঠিত বার্তা আছে", "অপঠিত বার্তা: {count}টি। কথোপকথন: {conversations}টি।"),
    },
}
_NOTIFY_FOOTER = {
    "en": "\n\nOpen: {link}\n\nChoose which emails you get: {settings}\n\n— CampusHaat",
    "bn": "\n\nখুলুন: {link}\n\nকোন ইমেইল পাবেন তা ঠিক করুন: {settings}\n\n— CampusHaat",
}
_BN_DIGITS = str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯")


def notification_text(kind: str, lang: str, **params: object) -> tuple[str, str]:
    lang = lang if lang in ("bn", "en") else "bn"
    if lang == "bn":  # counts in Bangla digits; order numbers stay as printed
        params = {k: str(v).translate(_BN_DIGITS) if k in ("count", "conversations") else v for k, v in params.items()}
    title, body = NOTIFY[kind][lang]
    return title.format(**params), body.format(**params)


def notification_email(kind: str, lang: str, link: str, settings_link: str, **params: object) -> tuple[str, str]:
    lang = lang if lang in ("bn", "en") else "bn"
    title, body = notification_text(kind, lang, **params)
    return title, body + _NOTIFY_FOOTER[lang].format(link=link, settings=settings_link)
