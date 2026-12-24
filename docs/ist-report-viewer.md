# IST display and protected report document links

- Actual timestamps remain UTC instants in the database and API. Render them in IST; Excel serial values are shifted for display only. Date-only DOB and DOJ remain stable, with UTC-midnight canonical storage.
- Update-request day/month/year reports use IST boundaries. Employee reports filter DOJ as a calendar date.
- Admin Excel/PDF document links point to the protected admin SPA. The production default is https://onboarding-admin-one.vercel.app; set optional ADMIN_PORTAL_URL to the trusted admin origin for a different deployment. Local default http://localhost:5173.
- Merge/deploy the **admin viewer first**, then backend. Fresh reports get the new links; existing exported files still contain the old API URLs. The legacy supervisor export API retains its existing links and access contract; the current mobile UI does not expose this export.
- No tokens or storage URLs in new hyperlinks. The viewer uses existing bearer authentication and the existing report authorization checks. Individual FORM/OTHER slots stay separate; Aadhaar front/back and ALL retain merge order.
- GET employee list/search no longer rewrites legacy unit names. Existing records are unchanged; any legacy normalization is an explicit operator decision.
- Mobile IST display changes require a separate app release. Do not change revision timestamps, authentication expiry, or storage paths.
