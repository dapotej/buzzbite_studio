// Throwaway email services: a free trial needs a real inbox (we email about the trial ending).
const DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org", "sharklasers.com", "grr.la", "10minutemail.com", "10minutemail.net",
  "temp-mail.org", "tempmail.com", "tempmail.net", "tempmailo.com", "temp-mail.io", "tempmail.dev", "tmpmail.org", "tmpmail.net", "throwawaymail.com",
  "yopmail.com", "yopmail.net", "yopmail.fr", "getnada.com", "nada.email", "dispostable.com", "maildrop.cc", "mailnesia.com", "mintemail.com",
  "trashmail.com", "trashmail.de", "trashmail.net", "fakeinbox.com", "mohmal.com", "emailondeck.com", "spamgourmet.com", "mailcatch.com",
  "moakt.com", "mytemp.email", "tempinbox.com", "tempr.email", "discard.email", "burnermail.io", "inboxkitten.com", "1secmail.com", "1secmail.net",
  "emailfake.com", "fakemail.net", "mailpoof.com", "33mail.com", "mail.tm", "linshiyouxiang.net", "spam4.me", "byom.de", "dropmail.me", "anonaddy.me",
]);
export const isDisposableEmail = (email: string) => DOMAINS.has(email.split("@")[1]?.toLowerCase() ?? "");
