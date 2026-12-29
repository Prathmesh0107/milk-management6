export const routeProducts = [
  { name: 'Hutatma Cow', brand: 'Hutatma', category: 'Cow' },
  { name: 'Hutatma Buffalo', brand: 'Hutatma', category: 'Buffalo' },
  { name: 'Gokul', brand: 'Gokul', category: '' },
  { name: 'Varna', brand: 'Varna', category: '' },
];
export function onRoute(p: { name: string; brand?: string | null; demo_batch_id?: string | null }) {
  if (p.demo_batch_id) return false;
  return /^(?:hutatma|हुतात्मा|gokul|गोकुळ|गोकुल|varna|warana|varana|वारणा)(?:$|[ (\-])/iu.test(
    (p.brand?.trim() || p.name).trim(),
  );
}
