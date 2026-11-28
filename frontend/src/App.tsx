// Hash routing (#/…) — எந்த static hosting-இலும் SPA fallback இல்லாமலே வேலை செய்யும்.
import { useEffect, useState } from "react";
import { useCart } from "./cart";
import { CartPage, DiagnosticsPage, OrderPage, OrdersPage, ReportsPage, ShopPage } from "./pages";

function useRoute() {
  const read = () => window.location.hash.replace(/^#/, "") || "/";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

const NAV = [
  ["#/", "Shop"],
  ["#/orders", "Orders"],
  ["#/reports", "Reports"],
  ["#/diagnostics", "Diagnostics"],
] as const;

export function App() {
  const route = useRoute();
  const cart = useCart();
  const orderMatch = route.match(/^\/orders\/([0-9a-f-]{36})$/);

  let page;
  if (route === "/cart") page = <CartPage cart={cart} />;
  else if (orderMatch) page = <OrderPage id={orderMatch[1]!} />;
  else if (route === "/orders") page = <OrdersPage />;
  else if (route === "/reports") page = <ReportsPage />;
  else if (route === "/diagnostics") page = <DiagnosticsPage />;
  else page = <ShopPage cart={cart} />;

  return (
    <>
      <header className="topbar">
        <a className="brand" href="#/">
          Test Shop
        </a>
        <nav className="nav">
          {NAV.map(([href, label]) => (
            <a key={href} href={href} className={`#${route}` === href ? "active" : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <a className="cart-link" href="#/cart">
          Cart{cart.count > 0 && <span className="badge">{cart.count}</span>}
        </a>
      </header>
      <main className="container">{page}</main>
      <footer className="footer">Demo store for platform testing — payments are simulated.</footer>
    </>
  );
}
