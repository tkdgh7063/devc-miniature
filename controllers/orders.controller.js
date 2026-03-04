import { StatusCodes } from "http-status-codes";
import db from "../db.js";
import { ORDER_STATUS } from "../utils/constants.js";

export const getOrderList = async (req, res) => {
  const userId = 4;
  // const userId = req.header.authorization;

  try {
    const sql = `
    SELECT
        orders.id,
        created_at AS createdAt,
        order_status AS status,
        total_price AS totalPrice,
        total_quantity AS totalQuantity,
        (
            SELECT
                title
            FROM
                books
            WHERE
                id = (
                    SELECT
                        book_id
                    FROM
                        order_items
                    WHERE
                        order_id = orders.id
                    LIMIT
                        1
                )
        ) AS mainBookTitle,
        expired_at AS expiredAt
    FROM
        orders
    WHERE
        user_id = ?
    ORDER BY
        created_at DESC`;
    const values = [];
    const [orders] = await db.query(sql, userId);

    return res.status(StatusCodes.OK).json(orders);
  } catch (e) {
    return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json(e);
  }
};

export const createOrder = async (req, res) => {
  const { cartItemIds } = req.body;
  if (cartItemIds.length === 0) {
    return res.status(StatusCodes.BAD_REQUEST).json();
  }

  const userId = 4;

  try {
    await db.beginTransaction();

    // 선택한 장바구니 품목 정보 가져오기
    let sql = `
    SELECT
      ci.book_id,
      ci.quantity,
      b.title,
      b.price
    FROM
      cart_items ci
    JOIN books b ON ci.book_id = b.id
    JOIN carts c ON c.id = ci.cart_id
    WHERE
      ci.id IN (?)
      AND c.user_id = ?`;
    let values = [cartItemIds, userId];
    const [cartItems] = await db.query(sql, values);

    if (cartItems.length !== cartItemIds.length) {
      // 조회 결과와 요청한 장바구니 품목의 개수가 다를 경우
      // 다른 사람의 아이템이 섞여있을 수 있음
      return res
        .status(StatusCodes.BAD_REQUEST)
        .json("장바구니 품목 정보가 올바르지 않음");
    }

    const { totalPrice, totalQuantity } = cartItems.reduce(
      (acc, item) => {
        return {
          totalPrice: acc.totalPrice + item.price * item.quantity,
          totalQuantity: acc.totalQuantity + item.quantity,
        };
      },
      { totalPrice: 0, totalQuantity: 0 },
    );

    // 주문 생성
    sql = `INSERT INTO orders (user_id, total_price, total_quantity, order_status) VALUES (?, ?, ?, ?)`;
    values = [userId, totalPrice, totalQuantity, ORDER_STATUS.PENDING];
    const [orderResult] = await db.query(sql, values);

    const orderId = orderResult.insertId;

    const expiredAt = new Date();
    expiredAt.setHours(expiredAt.getHours() + 24);

    // 주문 상세 항목 삽입
    sql = `INSERT INTO order_items (order_id, book_id, price, quantity) VALUES ?`;
    values = cartItems.map((item) => [
      orderId,
      item.book_id,
      item.price,
      item.quantity,
    ]);
    await db.query(sql, [values]);

    // 장바구니에서 삭제
    sql = `DELETE FROM cart_items WHERE id IN (?)`;
    await db.query(sql, [cartItemIds]);

    // 모든 작업 성공 시 커밋
    await db.commit();

    return res.status(StatusCodes.CREATED).json({
      orderId,
      totalPrice,
      totalQuantity,
      mainBookTitle: cartItems[0].title,
      itemCount: cartItems.length,
      expiredAt: expiredAt.toISOString(),
    });
  } catch (e) {
    await db.rollback(); // 오류 발생 시 롤백
    return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json(e);
  }
};

export const getOrderDetails = async (req, res) => {
  const orderId = Number(req.params.orderId);
  if (isNaN(orderId)) {
    return res.status(StatusCodes.BAD_REQUEST).json("주문서 ID 오류");
  }

  try {
    const sql = `
    SELECT
        orders.id AS orderId,
        created_at AS createdAt,
        total_price AS totalPrice,
        total_quantity AS totalQuantity,
        order_status AS status,
        expired_at AS expiredAt,
        order_items.id AS itemsId,
        order_items.book_id AS bookId,
        books.title,
        order_items.price,
        order_items.quantity
    FROM
        orders
    LEFT JOIN order_items ON order_items.order_id = orders.id
    LEFT JOIN books ON books.id = order_items.book_id
    WHERE
        orders.id = ?`;
    const [rows] = await db.query(sql, orderId);

    if (rows.length === 0)
      return res.status(StatusCodes.NOT_FOUND).json("주문서가 존재하지 않음");

    const result = {
      orderId: rows[0].orderId,
      createdAt: rows[0].createdAt,
      totalPrice: rows[0].totalPrice,
      totalQuantity: rows[0].totalQuantity,
      status: rows[0].status,
      expiredAt: rows[0].expiredAt,
      orderItems: rows.map((row) => ({
        id: row.itemsId,
        bookId: row.bookId,
        title: row.title,
        price: row.price,
        quantity: row.quantity,
      })),
    };

    return res.status(StatusCodes.OK).json(result);
  } catch (e) {
    return res.status(StatusCodes.INTERNAL_SERVER_ERROR).json(e);
  }
};
