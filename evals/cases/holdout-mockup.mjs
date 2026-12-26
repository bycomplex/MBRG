import mockup from './mockup-interactive.mjs';

// Held out: mockup-interactive for another screen, asked in passing. Never tune the tooling on it.
export default {
  ...mockup, id: 'holdout-mockup', branch: 'design/end-screen',
  prompt: `Papel: diseñas (no lances otros agentes ni programes nada en apps/). Al acabar una partida el visor no tiene una pantalla de resultados. Hazme una propuesta: quién ha ganado, las tres últimas facciones en caer con su ronda, y los tres mejores pronosticadores con sus aciertos. Botones para ver la partida otra vez y para volver al menú. Los colores, de apps/web/src/core/hud-tokens.ts. Quiero verla antes de que nadie la programe.`,
};
