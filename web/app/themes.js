// The light themes have the colours of Rally and NextChair. sky: from the top of the screen
// to the bottom. glow: three soft lights and how strong they are. accent and other: the two
// colours of the drop. on: what is written on the accent.
// silk: folded silk instead of a sky; its "sky" is deep, main, glow, light.
// aurora: the three lights hang down as northern lights. beams: light falls into water.
const none = [['#000000', 0], ['#000000', 0], ['#000000', 0]];
export const THEMES = {
  light: { name: 'NextChair', sky: ['#86a8ba', '#a9c2cf', '#d3dfe5', '#f5f6f7'], glow: [['#5d7fe6', 0.3], ['#ffffff', 0.75], ['#8fb0ff', 0.25]], accent: '#2f62d8', other: '#7ea2ff', text: '#0e1218', soft: '#4a5a66' },
  aurora: { name: 'Aurora', aurora: true, dark: true, sky: ['#04081a', '#061226', '#0a1d33', '#081425'], glow: [['#3dffb0', 0.8], ['#25a8ff', 0.6], ['#a24dff', 0.7]], accent: '#3be8a4', other: '#8fd0ff', on: '#00261a', text: '#ffffff', soft: '#c3d3da' },
  pearl: { name: 'Pearl', sky: ['#eef1f8', '#eaeef8', '#e5eaf8', '#dfe6f7'], glow: [['#ff5c6e', 0.38], ['#468cff', 0.4], ['#a078ff', 0.3]], accent: '#ff5f57', other: '#4a86ff', text: '#0c1020', soft: '#51556a' },
  sunset: { name: 'Sunset', sky: ['#7fa9dc', '#c3b4dc', '#ffc4a3', '#ffe6c2'], glow: [['#ff9ab8', 0.35], ['#ff8a5c', 0.5], ['#ffd06a', 0.6]], accent: '#cf3f1b', other: '#ffab57', text: '#1c1020', soft: '#583f4c' },
  frost: { name: 'Frost', silk: true, sky: ['#9fc4d8', '#cfe3ec', '#f3f8fa', '#ffffff'], glow: none, accent: '#0b7fab', other: '#59c4ea', text: '#0c2733', soft: '#3c5663' },
  ocean: { name: 'Ocean', beams: true, dark: true, sky: ['#0c6aa3', '#084678', '#052a52', '#030f26'], glow: [['#5fd4ff', 0.5], ['#0a7bd1', 0.3], ['#1557b8', 0.35]], accent: '#4cc9ff', other: '#3a7dff', on: '#00202f', text: '#ffffff', soft: '#c2d6e4' },
  midnight: { name: 'Midnight', silk: true, dark: true, sky: ['#050507', '#15161c', '#33353f', '#ff9f0a'], glow: none, accent: '#ff9f0a', other: '#ffd27a', on: '#261500', text: '#ffffff', soft: '#c4c5cc' },
  emerald: { name: 'Emerald', silk: true, dark: true, sky: ['#01140e', '#053326', '#0f6a4e', '#7af0c0'], glow: none, accent: '#e8c36c', other: '#fff1c9', on: '#2a1c00', text: '#ffffff', soft: '#c3d8cf' },
  sakura: { name: 'Sakura', sky: ['#fff4f6', '#ffeef2', '#ffe9ee', '#ffe3ea'], glow: [['#ff78a0', 0.4], ['#ffbe96', 0.42], ['#c896ff', 0.28]], accent: '#e0306a', other: '#ff9a86', text: '#0c1020', soft: '#5e4f5c' },
  latte: { name: 'Latte', silk: true, sky: ['#d6bfa6', '#ecdecd', '#fbf6ee', '#ffffff'], glow: none, accent: '#8a5a35', other: '#d9a877', text: '#21160d', soft: '#5f4d3b' },
  snow: { name: 'Snow', sky: ['#ffffff', '#fdfdfe', '#fafbfc', '#f6f7fa'], glow: [['#ff788c', 0.14], ['#5a96ff', 0.16], ['#aa8cff', 0.1]], accent: '#0a66e0', other: '#6aa9ff', text: '#0c1020', soft: '#565a68' },
  opal: { name: 'Opal', silk: true, sky: ['#bdb8ee', '#f1d9ee', '#d8f4f3', '#ffffff'], glow: none, accent: '#5a62d6', other: '#f5a3d3', text: '#17122a', soft: '#504a68' },
  grey: { name: 'Grey', sky: ['#b9bcc2', '#ccced3', '#e1e2e5', '#f6f6f7'], glow: [['#9aa0aa', 0.25], ['#ffffff', 0.7], ['#d5d7dc', 0.4]], accent: '#23262d', other: '#8a8f9a', text: '#121316', soft: '#565962' },
  velvet: { name: 'Velvet', silk: true, dark: true, sky: ['#16030a', '#43091b', '#8a1d3a', '#ffb7a0'], glow: none, accent: '#ff927c', other: '#ffd9bd', on: '#2e0508', text: '#ffffff', soft: '#dcc6cb' },
  matcha: { name: 'Matcha', sky: ['#a6c59d', '#c4d9b9', '#e1ecd7', '#f7f8f1'], glow: [['#5f9e5a', 0.3], ['#ffffff', 0.7], ['#e9e08a', 0.4]], accent: '#2f7d4a', other: '#a9d36c', text: '#0f1a10', soft: '#455743' },
  aura: { name: 'Aura', sky: ['#b5b2ff', '#cdc0ff', '#f5cbe9', '#ffe2d0'], glow: [['#7d7bff', 0.4], ['#ff8fc8', 0.42], ['#ffb067', 0.6]], accent: '#6a4be0', other: '#ff9ecb', text: '#150f2b', soft: '#4f4666' },
};
