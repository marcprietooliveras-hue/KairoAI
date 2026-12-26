# KairoAI

Asistente con voz, chat, memoria, tiempo, temporizadores, enlaces y Wikipedia.

## Publicarlo gratis

1. **Clave de Gemini:** entra en https://aistudio.google.com, inicia sesión y pulsa "Get API key". No actives la facturación.
2. **(Opcional) Clave de Groq:** créala en https://console.groq.com. Se usa si Gemini falla o llega al límite.
3. **GitHub:** crea un repositorio y sube el contenido de esta carpeta, con `package.json` en la raíz. No subas nunca un archivo `.env`.
4. **Vercel:** entra en https://vercel.com con GitHub, pulsa "Add New > Project" y elige el repositorio (Framework Preset: Other).
5. En **Environment Variables** añade:
   - `GEMINI_API_KEY`: tu clave
   - `GROQ_API_KEY`: opcional
   - `ACCESS_CODE`: una contraseña inventada, para que solo entres tú
6. Pulsa **Deploy**. Si cambias una variable después, haz "Redeploy".

## Inicio de sesión con Google (opcional)

1. Crea en https://console.firebase.google.com un proyecto **nuevo**, distinto del de Gemini, con el plan Spark.
2. Authentication: activa el proveedor Google y añade tu dominio `.vercel.app` en "Dominios autorizados".
3. Firestore: crea la base de datos en modo producción y pega `firestore.rules` en la pestaña "Reglas".
4. Copia el `firebaseConfig` de tu app web en `public/firebase-config.js`.
5. En Vercel añade `ALLOWED_EMAILS` con tu correo y haz Redeploy. `ACCESS_CODE` deja de usarse.

## Crear imágenes (opcional)

En https://dash.cloudflare.com abre Workers AI > REST API, crea un token de Workers AI y copia el Account ID. Añade en Vercel `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN` y haz Redeploy. Entender fotos no necesita nada extra.

## Buscar en internet (opcional)

Crea una clave gratuita en https://app.tavily.com, añádela en Vercel como `TAVILY_API_KEY` y haz Redeploy.

## Probarlo en tu PC

Con Node 20.6 o superior: copia `.env.example` como `.env`, pon tu clave, ejecuta `npm run local` y abre http://localhost:3000

## Personalizarlo

- Personalidad: `PERSONALITY` en `api/chat.js`
- Colores: arriba en `public/style.css`
- Modelo: variables `GEMINI_MODEL` y `GROQ_MODEL`

## A tener en cuenta

- Las conversaciones se envían a Google. No escribas datos sensibles.
- Con el Gemini gratuito, usa la app solo tú: sus condiciones piden el plan de pago para ofrecerla a otros usuarios en la UE.
- El dictado funciona en Chrome, Edge y Safari, y puede enviar el audio al fabricante del navegador.
- Los temporizadores solo suenan con la página abierta.
- El plan gratuito de Vercel es para uso personal, no comercial.
