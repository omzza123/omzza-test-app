// Cart — browser localStorage-இல் (கிடைக்காவிட்டால் memory-இல் மட்டும்).
import { useCallback, useEffect, useState } from "react";

export type Cart = Record<string, number>;
const KEY = "test-shop-cart";

function load(): Cart {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function useCart() {
  const [cart, setCart] = useState<Cart>(load);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(cart));
    } catch {
      /* private mode — memory-இல் மட்டும் */
    }
  }, [cart]);

  const setQuantity = useCallback((id: string, quantity: number) => {
    setCart((current) => {
      const next = { ...current };
      if (quantity <= 0) delete next[id];
      else next[id] = Math.min(10, quantity);
      return next;
    });
  }, []);
  const add = useCallback((id: string) => setCart((c) => ({ ...c, [id]: Math.min(10, (c[id] ?? 0) + 1) })), []);
  const clear = useCallback(() => setCart({}), []);
  const count = Object.values(cart).reduce((sum, q) => sum + q, 0);
  return { cart, add, setQuantity, clear, count };
}
