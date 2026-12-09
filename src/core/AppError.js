// Sab modules isi error class se error throw karein,
// taaki errorHandler har error ko ek jaisa response de.
//   throw new AppError("Product nahi mila", 404);

export default class AppError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.statusCode = statusCode;
  }
}
