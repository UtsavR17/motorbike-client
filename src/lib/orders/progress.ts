// Steps of the "Progress" line on the order page. Pure, so every case is unit tested.
//
// A database trigger (Task 66) moves a parts order on at the moment it is paid: store pickup
// goes straight to Ready for Pickup and home delivery under AUTO_DELIVERY_LIMIT straight to Out
// for Delivery. Those orders never have a Processing step. The shop never sets a status: this
// file only decides which steps to show for the status the database returned.

import { AUTO_DELIVERY_LIMIT } from '@/config/shop';
import type { MyOrder } from '@/lib/orders/my-order';
import { orderStatusLabel } from '@/lib/orders/status';

export interface OrderStep {
  label: string;
  done: boolean;
}

/** Does this parts order go through Processing (handled by staff)? */
function hasProcessingStep(order: Pick<MyOrder, 'status' | 'fulfilment' | 'total'>): boolean {
  // Still Paid or Processing: staff are handling it, whatever the total is.
  if (order.status === 'Paid' || order.status === 'Processing') return true;
  return order.fulfilment === 'Delivery' && order.total >= AUTO_DELIVERY_LIMIT;
}

export function orderSteps(order: Pick<MyOrder, 'status' | 'orderType' | 'fulfilment' | 'total'>): OrderStep[] {
  if (order.orderType === 'Reservation') {
    const reached = order.status === 'Completed' ? 3 : order.status === 'Paid' ? 2 : 0;
    const handedOver = orderStatusLabel('Reservation', 'Completed', order.fulfilment);
    return ['Deposit paid', 'Reserved', handedOver].map((label, i) => ({ label, done: reached > i }));
  }
  const steps = [
    'Paid',
    ...(hasProcessingStep(order) ? ['Processing'] : []),
    order.fulfilment === 'Pickup' ? 'Ready for Pickup' : 'Out for Delivery',
    'Completed',
  ];
  const reached = steps.indexOf(order.status);
  return steps.map((status, i) => ({
    label: orderStatusLabel('Parts', status, order.fulfilment),
    done: reached >= i,
  }));
}
