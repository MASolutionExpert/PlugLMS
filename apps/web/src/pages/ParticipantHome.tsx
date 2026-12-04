import { Card, Empty, Typography } from 'antd';

const { Title, Text } = Typography;

export default function ParticipantHome() {
  return (
    <Card>
      <Title level={4}>دوره‌های من</Title>
      <Empty
        description={
          <span>
            هنوز دوره‌ای برای شما تعریف نشده است.
            <br />
            <Text type="secondary">این بخش در فاز ۲ (دوره‌ها و شرکت‌کنندگان) تکمیل می‌شود.</Text>
          </span>
        }
        style={{ padding: '40px 0' }}
      />
    </Card>
  );
}
