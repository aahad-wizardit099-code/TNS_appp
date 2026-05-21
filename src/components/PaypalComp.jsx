import { PayPalScriptProvider } from "@paypal/react-paypal-js";

function PaypalCheckoutPage() {
  const initialOptions = {
    "client-id": "AbL_wF4dYtqcEEseDlnyhWuz1uqpINn3Ta3-x1Ku6kH5_Qrahs0KkvRZE6qXqenHzePATkKDqh8RZFe_", // ← Replace!
    currency: "USD",
    intent: "capture", // or "authorize"
  };

  return (
    <PayPalScriptProvider options={initialOptions}>
      <PaypalCheckoutPage />
    </PayPalScriptProvider>
  );
}

export default PaypalCheckoutPage;