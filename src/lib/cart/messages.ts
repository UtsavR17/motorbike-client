// Customer-facing cart messages shared by the product page and the drawer.

/** Toast text after a successful add (the quantity is shown when more than one was added). */
export function addedMessage(added: number, name: string): string {
  return added > 1 ? `${added} x ${name} added to your cart.` : `${name} has been added to your cart.`;
}
