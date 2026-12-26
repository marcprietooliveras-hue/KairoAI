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
   - `ACCESS_CODE`: una contraseña inventada, para que otros no gasten tu límite
6. Pulsa **Deploy**. Si cambias una variable después, haz "Redeploy".

## Probarlo en tu PC

Con Node 20.6 o superior: copia `.env.example` como `.env`, pon tu clave, ejecuta `npm run local` y abre http://localhost:3000

## Personalizarlo

- Personalidad: `PERSONALITY` en `api/chat.js`
- Colores: arriba en `public/style.css`
- Modelo: variables `GEMINI_MODEL` y `GROQ_MODEL`

## A tener en cuenta

- En el plan gratuito, Google puede usar las conversaciones para mejorar sus productos. No escribas datos sensibles.
- El dictado funciona en Chrome, Edge y Safari, y puede enviar el audio al fabricante del navegador.
- Los temporizadores solo suenan con la página abierta.
- El plan gratuito de Vercel es para uso personal, no comercial.
