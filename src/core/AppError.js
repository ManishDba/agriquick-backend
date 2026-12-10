// Sab modules isi error class se error throw karein, taaki errorHandler har
// error ko ek jaisa response de.
//
//   throw new AppError("Product not found", 404, { code: "PRODUCT_NOT_FOUND" });
//
// code   -> frontend isse user ki bhasha (Hindi/English) mein message dikhata hai
// params -> message ke variables (jaise { seconds: 42 })
// message (English) sirf fallback hai, jab frontend ke paas code ka anuvaad na ho.

export default class AppError extends Error {
  constructor(message, statusCode = 500, { code, params } = {}) {
    super(message);
    this.statusCode = statusCode;
    this.code = code || null;
    this.params = params || null;
    this.isOperational = true; // jaan-boojh kar diya gaya error: message user ko dikhana safe hai
  }
}
