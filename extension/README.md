# CIIE Form Autofill (browser extension)

Fills the first applicant's details on an external form from your CIIE portal profile.

## Install (once, Chrome or Edge)
1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this `extension` folder.

## Use
1. Open the CIIE portal in this browser and sign in.
2. Click the extension icon, then **Load my profile from the portal**.
3. Open the external form and click the icon, then **Fill this form**.
4. Check every field, then submit the form yourself.

## What it does and does not do
- Fills only name, email, phone, student ID, department and year, into the first matching field.
- Skips fields for team members, guardians, companies and other people, and skips passwords and uploads.
- Never overwrites text you have already typed, and never submits.
- Runs only when you click it. It reads one value from the portal tab: your own sign-in token, kept in browser session storage. It is removed when the browser closes.

## Limits
- Matching is by field label, name and placeholder. Unusual forms may need manual entry.
- "Institution name" is not in the profile, so it is not filled.
- Chrome and Edge only. Not published to a web store; it is loaded by hand.
