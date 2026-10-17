"""仅虚构劳动争议材料；使用工作区依赖Python运行，回归本身只依赖Poppler。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

root=Path(__file__).resolve().parent
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',30)
small=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',24)
image=Image.new('RGB',(1100,700),'white');draw=ImageDraw.Draw(image)
draw.text((50,50),'FICTIONAL PAYROLL - TEST ONLY',font=font,fill='black')
for y,text in enumerate(['Employer: Fictional Alpha Co.', 'Employee: Test Worker', 'Period: 2024-06',
                         'Salary due: CNY 6000.00', 'Paid by: Fictional Beta Co.', 'Scan contradicts native record: CNY 5000.00']):
 draw.text((50,150+y*65),text,font=small,fill='black')
image.save(root/'scan.png')
blur=image.filter(ImageFilter.GaussianBlur(9));blur.save(root/'blurred.png')
text='Fictional Alpha Co. payroll: 2024-06 salary CNY 5000.00.'
c=canvas.Canvas(str(root/'native.pdf'));c.drawString(40,780,'TEST ONLY - FICTIONAL LABOUR DISPUTE');c.drawString(40,740,text);c.save()
c=canvas.Canvas(str(root/'scan.pdf'));c.drawImage(ImageReader(image),20,350,width=550,height=350);c.save()
c=canvas.Canvas(str(root/'mixed.pdf'));c.drawString(40,740,text);c.showPage();c.drawImage(ImageReader(image),20,350,width=550,height=350);c.showPage();c.drawImage(ImageReader(blur),20,350,width=550,height=350);c.save()
