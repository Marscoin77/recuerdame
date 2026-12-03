/* ============================================================
   kinds.js — Los tipos de aviso, con su dibujo y su color.
   Elegir un dibujo es mucho más fácil que escribir.
   ============================================================ */

export const PICTO = (name) => `./img/p/${name}.svg`;

/*  id        → se guarda en la nota (note.kind)
    label     → lo que pone en la tarjeta grande
    title     → el texto del aviso por defecto
    picto     → dibujo (Fluent Emoji, en img/p/)
    emoji     → para las notificaciones del sistema
    tint      → fondo suave; ink → color fuerte (texto y borde)
    section   → compatibilidad con la versión anterior (Salud/Casa/Ocio/Otros) */
export const KINDS = [
  { id: "pastillas", label: "Pastillas",  title: "Tomar las pastillas",       picto: "pill",                      emoji: "💊", tint: "#FFE4E6", ink: "#9F1239", section: "salud" },
  { id: "medico",    label: "Médico",     title: "Ir al médico",              picto: "stethoscope",               emoji: "🩺", tint: "#E0E9FF", ink: "#1E3A8A", section: "salud" },
  { id: "llamar",    label: "Llamar",     title: "Llamar por teléfono",       picto: "telephone-receiver",        emoji: "📞", tint: "#FCE7F3", ink: "#9D174D", section: "ocio" },
  { id: "comer",     label: "Comer",      title: "Comer",                     picto: "fork-and-knife-with-plate", emoji: "🍽️", tint: "#FEF0D7", ink: "#8A4B08", section: "casa" },
  { id: "agua",      label: "Beber agua", title: "Beber un vaso de agua",     picto: "droplet",                   emoji: "💧", tint: "#DDF2FC", ink: "#075985", section: "salud" },
  { id: "pasear",    label: "Pasear",     title: "Salir a pasear",            picto: "person-walking",            emoji: "🚶", tint: "#DFF5E7", ink: "#14532D", section: "ocio" },
  { id: "compra",    label: "Compra",     title: "Hacer la compra",           picto: "shopping-cart",             emoji: "🛒", tint: "#EDE9FE", ink: "#4C1D95", section: "casa" },
  { id: "basura",    label: "Basura",     title: "Sacar la basura",           picto: "wastebasket",               emoji: "🗑️", tint: "#E7EBEF", ink: "#1F2937", section: "casa" },
  { id: "fuego",     label: "Apagar el fuego", title: "Apagar el fuego de la cocina", picto: "fire",             emoji: "🔥", tint: "#FFE7DA", ink: "#9A3412", section: "casa" },
  { id: "otra",      label: "Otra cosa",  title: "",                          picto: "memo",                      emoji: "📝", tint: "#F3ECE2", ink: "#5B3A1A", section: "otros", custom: true },
];

const BY_ID = Object.fromEntries(KINDS.map((k) => [k.id, k]));

// Notas de la versión anterior (sin "kind"): dibujo según su apartado.
const LEGACY = {
  salud: { picto: "hospital",        tint: "#E0F2E9", ink: "#14532D", emoji: "🏥" },
  casa:  { picto: "house",           tint: "#FEF0D7", ink: "#8A4B08", emoji: "🏠" },
  ocio:  { picto: "performing-arts", tint: "#F3E8FF", ink: "#581C87", emoji: "🎭" },
  otros: { picto: "star",            tint: "#E0E9FF", ink: "#1E3A8A", emoji: "⭐" },
};

export function kindOf(note) {
  if (note && note.kind && BY_ID[note.kind]) return BY_ID[note.kind];
  const leg = LEGACY[(note && note.section) || "otros"] || LEGACY.otros;
  return { id: "legacy", label: "", title: "", custom: true, ...leg };
}

export function kindById(id) { return BY_ID[id] || null; }

/** Momentos del día: la forma natural de decir la hora. */
export const MOMENTS = [
  { id: "manana",   label: "Por la mañana", h: 9,  m: 0, picto: "sunrise" },
  { id: "mediodia", label: "A mediodía",    h: 14, m: 0, picto: "sun" },
  { id: "tarde",    label: "Por la tarde",  h: 18, m: 0, picto: "sunset" },
  { id: "noche",    label: "Por la noche",  h: 21, m: 0, picto: "crescent-moon" },
];
