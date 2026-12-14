// Runs in the form page. Fills the first applicant's empty fields only.
(function (root) {
  function setValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function labelOf(el) {
    const label = el.labels && el.labels[0];
    return label ? label.textContent : '';
  }

  root.CIIEAutofill = function (profile) {
    const values = {
      name: profile.name,
      email: profile.email,
      phone: profile.phone,
      studentId: profile.student_id,
      dept: profile.dept,
      year: profile.year
    };
    const filled = [];
    const done = new Set();
    const fields = [...document.querySelectorAll('input, textarea')];
    for (const el of fields) {
      if (!el.offsetParent || el.disabled || el.readOnly) continue;
      const key = root.CIIEMatcher.classifyAttrs({
        type: el.type,
        name: el.name,
        id: el.id,
        placeholder: el.placeholder,
        autocomplete: el.autocomplete,
        label: labelOf(el)
      });
      // Only the first matching field of each kind: the first applicant.
      if (!key || done.has(key) || !values[key]) continue;
      // Never overwrite what the student already typed.
      if (el.value && el.value.trim()) {
        done.add(key);
        continue;
      }
      setValue(el, values[key]);
      el.style.outline = '2px solid #2563eb';
      done.add(key);
      filled.push(key);
    }
    const missing = Object.keys(values).filter((k) => !values[k]);
    return { filled, missing };
  };
})(window);
