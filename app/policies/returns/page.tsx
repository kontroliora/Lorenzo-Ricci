import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Политика за Връщане и Замяна",
  description: "Връщане или замяна до 30 дни за продукти, закупени на редовна цена. Промоционалните продукти не подлежат на връщане или замяна.",
};

export default function ReturnsPage() {
  return (
    <div className="min-h-screen pt-[116px] pb-24">
      <div className="py-20 px-5 sm:px-8 text-center bg-ivory-paper border-b border-border">
        <p className="section-tag mb-4">Ваши права</p>
        <h1 className="font-serif text-display-lg text-charcoal mb-4">Политика за Връщане и Замяна</h1>
        <div className="gold-divider" />
      </div>

      <div className="max-w-3xl mx-auto px-5 sm:px-8 mt-12">
        <PolicySection title="Връщане и замяна - 30 дни">
          <p>
            Право на връщане или замяна в срок{" "}
            <strong className="text-charcoal font-normal">до 30 дни от получаване на пратката</strong> важи единствено за продукти, които не са били на промоционална/намалена цена към момента на поръчката.
          </p>
          <p className="mt-3">
            Продукти, закупени на промоция (вкл. оферти тип 1+1, Black Friday и други намаления),{" "}
            <strong className="text-charcoal font-normal">не подлежат на връщане или замяна</strong>.
          </p>
        </PolicySection>

        <PolicySection title="Дефектни продукти">
          <p>
            Ако продукт е дефектен или не отговаря на описанието, имате право на замяна или възстановяване съгласно законовата гаранция за съответствие - <strong className="text-charcoal font-normal">независимо дали е закупен на редовна или намалена цена</strong> и независимо от горните срокове.
          </p>
          <p>
            Отделно от законовите Ви права Lorenzo Ricci предоставя и <strong className="text-charcoal font-normal">търговска гаранция</strong>: 5 години за часовници и доживотна за бижута. Условията са описани в{" "}
            <a href="/warranty/jewelry" className="text-navy hover:underline">Гаранционни условия</a>.
          </p>
        </PolicySection>

        <PolicySection title="Условия">
          <p>
            Артикулите за връщане трябва да са в ново, неизползвано състояние, с оригиналната опаковка, всички придружаващи аксесоари и касова бележка/фактура.
          </p>
        </PolicySection>

        <PolicySection title="Възстановяване на суми">
          <p>
            Възстановяването на суми се извършва{" "}
            <strong className="text-charcoal font-normal">единствено по банков път</strong>.
          </p>
        </PolicySection>

        <PolicySection title="Повреден при транспорт">
          <p>
            Ако продуктът е пристигнал повреден, свържете се с нас в рамките на{" "}
            <strong className="text-charcoal font-normal">24 часа</strong> от получаването с номер на поръчка и снимки/видео на{" "}
            <a href="mailto:info@lorenzo-ricci.com" className="text-navy hover:underline">info@lorenzo-ricci.com</a>.
          </p>
        </PolicySection>

        <PolicySection title="Процес на връщане / замяна">
          <ol className="list-decimal list-inside flex flex-col gap-3">
            <li>Пишете на info@lorenzo-ricci.com с номера на поръчката</li>
            <li>Ще ви изпратим инструкции за връщане</li>
            <li>След получаване и проверка - възстановяваме сумата или изпращаме замяна</li>
          </ol>
        </PolicySection>

        <PolicySection title="Разходи за доставка при връщане">
          <p>
            Разходите за връщане при отказ или замяна са{" "}
            <strong className="text-charcoal font-normal">за сметка на клиента</strong>. При дефектен продукт или наша грешка разходите поемаме ние.
          </p>
        </PolicySection>

        <PolicySection title="Контакт">
          <p>
            Email:{" "}
            <a href="mailto:info@lorenzo-ricci.com" className="text-navy hover:underline">
              info@lorenzo-ricci.com
            </a>
            <br />
            Понеделник-Петък, 10:00-18:00 ч.
          </p>
        </PolicySection>
      </div>
    </div>
  );
}

function PolicySection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="font-serif text-xl text-charcoal mb-4">{title}</h2>
      <div className="font-sans text-sm font-light text-ink-soft leading-relaxed tracking-wide">
        {children}
      </div>
      <div className="mt-8 h-px bg-border" />
    </section>
  );
}
