// The light themes have the colours of Rally and NextChair. Midnight and Frost are folded
// silk and Dusk is dark waves instead of a sky; for them "sky" is deep, main, glow, light.
// sky: from the top of the screen to the bottom. glow: three soft lights and how strong
// they are. accent and other: the two colours of the drop.
export const THEMES = {
  light: { name: 'NextChair', sky: ['#86a8ba', '#a9c2cf', '#d3dfe5', '#f5f6f7'], glow: [['#5d7fe6', 0.3], ['#ffffff', 0.75], ['#8fb0ff', 0.25]], accent: '#2f62d8', other: '#7ea2ff', text: '#0e1218', soft: '#4a5a66' },
  pearl: { name: 'Pearl', sky: ['#eef1f8', '#eaeef8', '#e5eaf8', '#dfe6f7'], glow: [['#ff5c6e', 0.38], ['#468cff', 0.4], ['#a078ff', 0.3]], accent: '#ff5f57', other: '#4a86ff', text: '#0c1020', soft: '#51556a' },
  frost: { name: 'Frost', silk: true, sky: ['#9fc4d8', '#cfe3ec', '#f3f8fa', '#ffffff'], glow: [['#ffffff', 0], ['#ffffff', 0], ['#ffffff', 0]], accent: '#0b7fab', other: '#59c4ea', text: '#0c2733', soft: '#3c5663' },
  midnight: { name: 'Midnight', silk: true, dark: true, sky: ['#050507', '#15161c', '#33353f', '#ff9f0a'], glow: [['#000000', 0], ['#000000', 0], ['#000000', 0]], accent: '#ff9f0a', other: '#ffd27a', text: '#ffffff', soft: '#c4c5cc' },
  dusk: { name: 'Dusk', waves: true, dark: true, sky: ['#070713', '#191734', '#4d4799', '#c3bcff'], glow: [['#5b86bd', 0.62], ['#000000', 0], ['#000000', 0]], accent: '#a79dff', other: '#e2deff', text: '#ffffff', soft: '#c6c4da' },
  sakura: { name: 'Sakura', sky: ['#fff4f6', '#ffeef2', '#ffe9ee', '#ffe3ea'], glow: [['#ff78a0', 0.4], ['#ffbe96', 0.42], ['#c896ff', 0.28]], accent: '#e0306a', other: '#ff9a86', text: '#0c1020', soft: '#5e4f5c' },
  snow: { name: 'Snow', sky: ['#ffffff', '#fdfdfe', '#fafbfc', '#f6f7fa'], glow: [['#ff788c', 0.14], ['#5a96ff', 0.16], ['#aa8cff', 0.1]], accent: '#0a66e0', other: '#6aa9ff', text: '#0c1020', soft: '#565a68' },
  grey: { name: 'Grey', sky: ['#b9bcc2', '#ccced3', '#e1e2e5', '#f6f6f7'], glow: [['#9aa0aa', 0.25], ['#ffffff', 0.7], ['#d5d7dc', 0.4]], accent: '#23262d', other: '#8a8f9a', text: '#121316', soft: '#565962' },
};
