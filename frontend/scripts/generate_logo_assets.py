import os
import base64
from PIL import Image

src_path = r'C:/Users/hp/.gemini/antigravity/brain/40338330-d0dc-457b-b6a3-f8e55bf66aa3/.user_uploaded/media_1795285860098_4be733c7.jpg'
dest_dir = r'frontend/public'

os.makedirs(dest_dir, exist_ok=True)

img = Image.open(src_path).convert('RGB')
bg_color = (35, 46, 78) # #232e4e

print(f"Loaded source image: {img.size}, mode: {img.mode}")

# 1. logo.png (1024x1024 master)
logo_path = os.path.join(dest_dir, 'logo.png')
img.save(logo_path, 'PNG', optimize=True)
print(f"Saved: {logo_path}")

# 2. logo-512.png & pwa-512x512.png
img_512 = img.resize((512, 512), Image.Resampling.LANCZOS)
img_512.save(os.path.join(dest_dir, 'logo-512.png'), 'PNG', optimize=True)
img_512.save(os.path.join(dest_dir, 'pwa-512x512.png'), 'PNG', optimize=True)
print("Saved: logo-512.png & pwa-512x512.png")

# 3. logo-192.png & pwa-192x192.png
img_192 = img.resize((192, 192), Image.Resampling.LANCZOS)
img_192.save(os.path.join(dest_dir, 'logo-192.png'), 'PNG', optimize=True)
img_192.save(os.path.join(dest_dir, 'pwa-192x192.png'), 'PNG', optimize=True)
print("Saved: logo-192.png & pwa-192x192.png")

# 4. logo-maskable.png & maskable-icon-512x512.png
# Scale 0.80 onto 512x512 canvas so all elements are well within the 80% safe zone circle
maskable_size = 512
inner_size = int(maskable_size * 0.80) # 409px
img_scaled = img.resize((inner_size, inner_size), Image.Resampling.LANCZOS)
maskable_img = Image.new('RGB', (maskable_size, maskable_size), bg_color)
offset = ((maskable_size - inner_size) // 2, (maskable_size - inner_size) // 2)
maskable_img.paste(img_scaled, offset)
maskable_img.save(os.path.join(dest_dir, 'logo-maskable.png'), 'PNG', optimize=True)
maskable_img.save(os.path.join(dest_dir, 'maskable-icon-512x512.png'), 'PNG', optimize=True)
print("Saved: logo-maskable.png & maskable-icon-512x512.png")

# 5. apple-touch-icon.png (180x180)
img_180 = img.resize((180, 180), Image.Resampling.LANCZOS)
img_180.save(os.path.join(dest_dir, 'apple-touch-icon.png'), 'PNG', optimize=True)
print("Saved: apple-touch-icon.png")

# 6. favicon.png (64x64)
img_64 = img.resize((64, 64), Image.Resampling.LANCZOS)
img_64.save(os.path.join(dest_dir, 'favicon.png'), 'PNG', optimize=True)
print("Saved: favicon.png")

# 7. favicon-32x32.png
img_32 = img.resize((32, 32), Image.Resampling.LANCZOS)
img_32.save(os.path.join(dest_dir, 'favicon-32x32.png'), 'PNG', optimize=True)
print("Saved: favicon-32x32.png")

# 8. favicon-16x16.png
img_16 = img.resize((16, 16), Image.Resampling.LANCZOS)
img_16.save(os.path.join(dest_dir, 'favicon-16x16.png'), 'PNG', optimize=True)
print("Saved: favicon-16x16.png")

# 9. favicon.ico
ico_sizes = [(16, 16), (32, 32), (48, 48)]
img.save(os.path.join(dest_dir, 'favicon.ico'), format='ICO', sizes=ico_sizes)
print("Saved: favicon.ico")

# 10. favicon.svg (with embedded base64 PNG so SVG-preferring browsers display it crisp and exact)
with open(os.path.join(dest_dir, 'logo-512.png'), 'rb') as f:
    b64_data = base64.b64encode(f.read()).decode('utf-8')

svg_content = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%">
  <image href="data:image/png;base64,{b64_data}" width="512" height="512"/>
</svg>
'''
with open(os.path.join(dest_dir, 'favicon.svg'), 'w', encoding='utf-8') as f:
    f.write(svg_content)
print("Saved: favicon.svg")

print("All logo assets generated successfully!")
