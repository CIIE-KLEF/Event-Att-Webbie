// Optional email notifications via Resend free tier. Controlled by FEATURE_EMAIL_NOTIFICATIONS flag.

interface ResendEnv {
  RESEND_API_KEY?: string;
  FEATURE_EMAIL_NOTIFICATIONS?: string;
}

export async function sendEmail(_env: ResendEnv, to: string, subject: string, html: string): Promise<boolean> {
  if (_env.FEATURE_EMAIL_NOTIFICATIONS !== 'true' || !_env.RESEND_API_KEY) {
    return false;
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${_env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'CIIE Portal <notifications@resend.dev>',
        to,
        subject,
        html
      })
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function notifyRequestDecision(_env: ResendEnv, studentEmail: string, requestName: string, status: string): Promise<void> {
  await sendEmail(
    _env,
    studentEmail,
    `Your request "${requestName}" is now ${status}`,
    `<p>Your request <strong>${requestName}</strong> has been updated. New status: <strong>${status}</strong>.</p>`
  );
}
