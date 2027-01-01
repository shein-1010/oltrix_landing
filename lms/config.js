/* ============================================================================
   Oltrix Education LMS - public frontend configuration
   ----------------------------------------------------------------------------
   Fill in the two values below after creating your Supabase project
   (Supabase Dashboard -> Project Settings -> API).

   These two values are PUBLIC by design (the anon key only unlocks what your
   Row Level Security policies allow). This file is served to every visitor.

   NEVER put any of these in this file or anywhere in the public repository:
     - Supabase service_role key
     - Razorpay Key Secret or Webhook Secret
     - Resend API key (certificate emails)
     - Cloudflare R2 secret access key (optional materials storage)
   Those live only in Supabase Edge Function secrets (see SETUP.md).
   ========================================================================== */
window.LMS_CONFIG = {
  SUPABASE_URL: 'https://jvogdshvreucntdzcaxb.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp2b2dkc2h2cmV1Y250ZHpjYXhiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg2OTg1NjEsImV4cCI6MjExNDI3NDU2MX0.8dfff0AefpZGivgfL9r9_VWdoNqCfgSpdz5QhHUvUG8',
  // Optional - only needed if you proxy the functions through a custom domain.
  // Defaults to `${SUPABASE_URL}/functions/v1`.
  FUNCTIONS_URL: ''
};
