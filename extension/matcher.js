// Decides which profile field a form input asks for. Plain rules, no network.
// Loaded as a classic script (sets globalThis.CIIEMatcher) and also imported by tests.
(function (root) {
  // Fields that belong to another person or to other data are never filled.
  const OTHER = /member|team|second|2nd|third|3rd|additional|guardian|father|mother|parent|emergency|spouse|nominee|company|organi[sz]ation|institution|college|school|event|project/i;
  const NEVER = /password|search|captcha|user ?name|otp|upload|file|amount|fee|date|time|url|website|address/i;

  const RULES = [
    ['email', /e-?mail/i],
    ['phone', /phone|mobile|contact\s*(no|number)|whatsapp/i],
    ['studentId', /reg(istration)?\s*(no|number|id)|roll\s*(no|number)|student\s*id|enrol?ment\s*(no|number|id)|\bsid\b/i],
    ['dept', /branch|department|dept|programme|program\b|course/i],
    ['year', /\byear\b|semester/i],
    ['name', /full\s*name|applicant\s*name|student\s*name|\bname\b/i]
  ];

  // attrs: { type, name, id, placeholder, autocomplete, label }
  function classifyAttrs(attrs) {
    const text = [attrs.name, attrs.id, attrs.placeholder, attrs.autocomplete, attrs.label]
      .filter(Boolean)
      .join(' ');
    if (attrs.type === 'password' || attrs.type === 'file' || attrs.type === 'hidden') return null;
    if (OTHER.test(text) || NEVER.test(text)) return null;
    if (attrs.type === 'email') return 'email';
    if (attrs.type === 'tel') return 'phone';
    for (const [key, re] of RULES) {
      if (re.test(text)) return key;
    }
    return null;
  }

  root.CIIEMatcher = { classifyAttrs };
})(typeof globalThis !== 'undefined' ? globalThis : window);
