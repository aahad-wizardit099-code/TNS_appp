// PayPalButton.jsx
import { PayPalButtons } from "@paypal/react-paypal-js";

function PayPalButton({ amount }) {
  const createOrder = (data, actions) => {
    // Ensure amount is valid and properly formatted
    const validAmount = amount && parseFloat(amount) > 0 
      ? parseFloat(amount).toFixed(2) 
      : "0.01"; // Minimum PayPal amount
    
    return actions.order.create({
      purchase_units: [
        {
          amount: {
            value: validAmount, // Dynamic amount converted from INR to USD
          },
          description: "Your product/service description",
        },
      ],
    });
  };

  const onApprove = async (data, actions) => {
    try {
      const details = await actions.order.capture();

      const res = await fetch('https://cloudphone.twmresearchalert.com/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderID: data.orderID })
      });

      const result = await res.json();
      if (result.success) {
        alert(`✅ Payment confirmed for ${result.payer.name}`);
      } else {
        alert(`❌ ${result.error}`);
      }
    } catch (error) {
      console.error('Error processing payment:', error);
      alert('❌ Failed to process payment confirmation. Please contact support.');
    }
  };

  const onError = (err) => {
    console.error("PayPal checkout error:", err);
    // ❌ Handle failure
  };

  return (
    <PayPalButtons
      createOrder={createOrder}
      onApprove={onApprove}
      onError={onError}
      style={{ layout: "vertical" }} // Optional styling
    />
  );
}

export default PayPalButton;