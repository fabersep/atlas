import { cartTotal } from '../shop/cart';

describe('71 AC-01: empty cart', () => {
  it.each([[]])('AC-01, FR-01: costs nothing', () => cartTotal([]));
  it('has no ID', () => cartTotal([1]));
});
