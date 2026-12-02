/* ==========================================================================
   CONFIGURACIÓN DE ESTA TIENDA
   Es el único archivo que cambia de una tienda a otra. Se carga antes que api.js.
   ========================================================================== */

/* MODO DEMOSTRACIÓN
   true  -> tienda de demo: cartel de demostración, enlace al panel Admin, ofertas de
            ejemplo y acceso al admin con contraseña (solo para mostrar).
   false -> tienda de un cliente: sin cartel ni enlace público al Admin, todo apagado hasta
            que el vendedor lo configure, y acceso al admin solo con Google. */
const DEMO_MODE = true;

/* CREDENCIALES
   Usá SIEMPRE la clave pública (anon / publishable) de Supabase.
   NUNCA pongas la clave "service_role" en ningún archivo de la tienda. */
const API_CREDENTIALS = {
  USE_CLOUD_APIS: true,

  SUPABASE_URL: "https://dgpgqytsyvfrajzmpntd.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_uIpTOA7xdVreo6aEBZ_B9g_sMiMNePe",

  CLOUDINARY_CLOUD_NAME: "wwlzs2nu",
  CLOUDINARY_UPLOAD_PRESET: "hannova_fotos"
};
