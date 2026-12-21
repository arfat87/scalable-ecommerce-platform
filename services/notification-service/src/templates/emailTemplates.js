export function buildNotificationMessage(routingKey, event) {
  const data = event?.data || {};

  switch (routingKey) {
    case "order.created":
      return {
        level: "info",
        subject: `Order #${data.orderId} Confirmed`,
        body: `Your order #${data.orderId} for ${data.currency || "INR"} ${data.totalAmount} has been placed.`,
        meta: {
          orderId: data.orderId,
          userId: data.userId,
          totalAmount: data.totalAmount,
          correlationId: event?.correlationId || null,
        },
      };
    case "payment.succeeded":
      return {
        level: "info",
        subject: `Payment Receipt for Order #${data.orderId}`,
        body: `Payment #${data.paymentId} of amount ${data.amount} succeeded.`,
        meta: {
          orderId: data.orderId,
          paymentId: data.paymentId,
          amount: data.amount,
          correlationId: event?.correlationId || null,
        },
      };
    case "payment.failed":
      return {
        level: "warn",
        subject: `Payment Failed for Order #${data.orderId}`,
        body: `Payment failed: ${data.reason || "Unknown reason"}. Please retry checkout.`,
        meta: {
          orderId: data.orderId,
          reason: data.reason,
          correlationId: event?.correlationId || null,
        },
      };
    case "order.shipped":
      return {
        level: "info",
        subject: `Order #${data.orderId} Has Shipped!`,
        body: `Good news! Your order #${data.orderId} is on its way.`,
        meta: {
          orderId: data.orderId,
          userId: data.userId,
          correlationId: event?.correlationId || null,
        },
      };
    default:
      return null;
  }
}
