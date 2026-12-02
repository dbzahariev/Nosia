export default {
  async fetch(request, env) {
    if (request.method === "GET") {
      return new Response(`
        <html lang="bg">
        <meta charset="UTF-8">
        <title>NOSIA AI Test</title>
        <body style="font-family:Arial;max-width:650px;margin:40px auto">
          <h1>NOSIA AI Test</h1>
          <form method="POST" enctype="multipart/form-data">
            <label>Парола:</label><br>
            <input name="secret" type="password" required><br><br>

            <label>Prompt:</label><br>
            <textarea name="prompt" rows="6"
              style="width:100%" required></textarea><br><br>

            <label>Изображение (по желание):</label><br>
            <input type="file" name="image"
              accept="image/png,image/jpeg,image/webp"><br><br>

            <button type="submit">Генерирай</button>
          </form>
        </body>
        </html>
      `, {
        headers: {
          "Content-Type": "text/html; charset=UTF-8"
        }
      });
    }

    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    try {
      const data = await request.formData();

      if (!env.TEST_SECRET ||
          data.get("secret") !== env.TEST_SECRET) {
        return new Response("Invalid password", { status: 401 });
      }

      const form = new FormData();
      form.append("prompt", data.get("prompt"));
      form.append("width", "512");
      form.append("height", "512");

      const image = data.get("image");

      if (image instanceof File && image.size > 0) {
        form.append("input_image_0", image);
      }

      const body = new Response(form);

      const result = await env.AI.run(
        "@cf/black-forest-labs/flux-2-klein-4b",
        {
          multipart: {
            body: body.body,
            contentType: body.headers.get("content-type")
          }
        }
      );

      return new Response(
        Uint8Array.from(atob(result.image),
          c => c.charCodeAt(0)),
        {
          headers: {
            "Content-Type": "image/png",
            "Cache-Control": "no-store"
          }
        }
      );

    } catch (error) {
      return Response.json({
        error: String(error)
      }, { status: 500 });
    }
  }
};